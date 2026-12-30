// The project's own website or app, started for the Preview window: one at a time, in the same
// sandbox as an agent. Its ports exist only in there. The window reaches them through a proxy that
// asks for a password and connects to nothing else.

import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'

import { AGENT_HOME, findProgram, launch, projectRefusal } from './brains/process.mjs'

const LOCKS = { 'bun.lock': 'bun', 'bun.lockb': 'bun', 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn' }
const SCRIPTS = ['dev', 'start', 'serve', 'preview']
const USUAL_PORT = 3000
const LOOK_MS = 500
const MAX_LOG = 8000
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]']
// pasta says this on kernels where a sandbox may not send pings. It means nothing to the user.
const PASTA_NOTE = /^.*ping_group_range.*\n/gm
const NAMED_PORT = /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})|\bport:?\s+(\d{2,5})/gi

/** The script of package.json that starts this project, or null. */
export function startScript(project) {
  try {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8'))

    return SCRIPTS.find(name => typeof scripts?.[name] === 'string') ?? null
  } catch {
    return null
  }
}

// How to run the project's package manager. npm is started through its own script, because what is
// on PATH may be a wrapper that needs files the sandbox does not have.
function packageManager(project) {
  const lock = Object.keys(LOCKS).find(name => fs.existsSync(path.join(project, name)))
  const other = lock && findProgram(LOCKS[lock])
  const node = findProgram('node')
  const npm = findProgram('npm')

  if (!node || !(other || npm)) throw new Error('Node.js is not installed. SPQR needs it to start this project')

  const realNode = fs.realpathSync(node)

  if (other) return { command: [fs.realpathSync(other)], name: LOCKS[lock], node: realNode }

  const real = fs.realpathSync(npm)
  const script = real.endsWith('.js') ? real : path.resolve(realNode, '../../lib/node_modules/npm/bin/npm-cli.js')

  return { command: [realNode, script], name: 'npm', node: realNode, files: path.resolve(script, '../..') }
}

/** The ports a program named in its output, in that order. */
export const portsIn = log =>
  [...new Set([...log.matchAll(NAMED_PORT)].map(match => Number(match[1] ?? match[2])))].filter(port => port < 65_536)

function pageProxy(socketFile) {
  const password = randomBytes(24).toString('hex')
  const expected = `Basic ${Buffer.from(`spqr:${password}`).toString('base64')}`
  const open = new Set()

  const dial = port => {
    const socket = net.connect(socketFile)

    socket.write(`${port}\n`)
    open.add(socket)
    socket.once('close', () => open.delete(socket))

    return socket
  }

  const agent = new http.Agent({ keepAlive: true, maxSockets: 8 })

  agent.createConnection = ({ port }) => dial(port)

  const refusal = (req, url) =>
    req.headers['proxy-authorization'] !== expected ? 407 : url && LOOPBACK.includes(url.hostname) ? 0 : 403

  const parse = text => (URL.canParse(text) ? new URL(text) : null)

  const server = http.createServer((req, res) => {
    const url = parse(req.url)
    const refused = refusal(req, url?.protocol === 'http:' ? url : null)

    if (refused) {
      return res.writeHead(refused, refused === 407 ? { 'proxy-authenticate': 'Basic realm="SPQR"' } : {}).end()
    }

    const headers = { ...req.headers }

    delete headers['proxy-authorization']
    delete headers['proxy-connection']

    const asked = http.request(
      { agent, headers, host: 'localhost', method: req.method, path: url.pathname + url.search, port: Number(url.port || 80) },
      answer => {
        res.writeHead(answer.statusCode, answer.statusMessage, answer.rawHeaders)
        answer.pipe(res)
        answer.on('error', () => res.destroy())
      }
    )

    asked.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()))
    res.on('close', () => asked.destroy())
    req.pipe(asked)
  })

  // A WebSocket, which is how most projects reload themselves.
  server.on('connect', (req, socket, head) => {
    const url = parse(`http://${req.url}`)
    const refused = refusal(req, url)

    socket.on('error', () => {})

    if (refused) {
      const ask = refused === 407 ? 'Proxy-Authenticate: Basic realm="SPQR"\r\n' : ''

      return socket.end(`HTTP/1.1 ${refused} Refused\r\n${ask}Content-Length: 0\r\nConnection: close\r\n\r\n`)
    }

    const page = dial(Number(url.port || 80))

    page.on('error', () => socket.destroy())
    socket.on('close', () => page.destroy())
    page.on('close', () => socket.destroy())
    socket.write('HTTP/1.1 200 Connected\r\n\r\n')
    page.write(head)
    socket.pipe(page).pipe(socket)
  })

  return {
    password,
    answers: port =>
      new Promise(resolve => {
        const asked = http.get({ createConnection: () => dial(port), headers: { host: `localhost:${port}` }, timeout: 20_000 }, () => {
          resolve(true)
          asked.destroy()
        })

        asked.on('timeout', () => asked.destroy())
        asked.on('error', () => resolve(false))
      }),
    listen: () => new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', () => resolve(server.address().port))),
    close() {
      server.close()
      server.closeAllConnections()
      open.forEach(socket => socket.destroy())
    }
  }
}

/** Starts and stops the project in the Preview window. `onChange` runs whenever `state()` has changed. */
export function projectRunner({ home, onChange }) {
  let run = null

  const state = () => run && { id: run.id, log: run.log, project: run.project, status: run.status }

  const set = (own, changes) => {
    if (run !== own) return

    Object.assign(own, changes)
    onChange(state())
  }

  async function stop() {
    const own = run

    if (!own) return

    run = null
    onChange(null)
    own.stopping.abort()
    own.proxy.close()
    await own.ended
    fs.rmSync(own.socket, { force: true })
  }

  function step(own, manager, args, page) {
    const [program, ...first] = manager.command
    const bin = path.join(own.cache, 'bin')

    // Scripts call their package manager by name.
    fs.mkdirSync(bin, { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(bin, manager.name), `#!/bin/sh\nexec ${manager.command.map(part => `'${part}'`).join(' ')} "$@"\n`, { mode: 0o700 })

    const child = launch({
      program,
      args: [...first, ...args],
      cwd: own.project,
      access: 'can_edit',
      home,
      attachments: '',
      readable: [manager.node, manager.files].filter(Boolean).map(file => [file, file]),
      state: { from: own.cache, to: `${AGENT_HOME}/.cache` },
      agentEnv: {
        BROWSER: 'none',
        FORCE_COLOR: '0',
        PATH: [`${AGENT_HOME}/.cache/bin`, path.dirname(manager.node), '/usr/bin', '/bin'].join(':'),
        PORT: String(USUAL_PORT),
        npm_config_cache: `${AGENT_HOME}/.cache/npm`,
        npm_config_update_notifier: 'false'
      },
      page,
      signal: own.stopping.signal
    })

    const read = piece => {
      const log = (own.log + stripVTControlCharacters(String(piece))).replace(PASTA_NOTE, '').slice(-MAX_LOG)

      if (page) own.ports = [...new Set([...own.ports, ...portsIn(log)])]
      set(own, { log })
    }

    child.stdout.on('data', read)
    child.stderr.on('data', read)

    return new Promise((resolve, reject) => child.once('error', reject).once('close', resolve))
  }

  async function look(own) {
    while (run === own && own.status === 'starting') {
      for (const port of [...own.ports, USUAL_PORT]) {
        if (await own.proxy.answers(port)) return set(own, { port, status: 'running' })
      }
      await new Promise(resolve => setTimeout(resolve, LOOK_MS))
    }
  }

  async function work(own, script) {
    const manager = packageManager(own.project)

    if (!fs.existsSync(path.join(own.project, 'node_modules')) && needsInstall(own.project)) {
      set(own, { status: 'installing' })

      const code = await step(own, manager, ['install'])

      if (own.stopping.signal.aborted) return
      if (code) return set(own, { status: 'failed' })
    }

    set(own, { status: 'starting' })
    void look(own)
    await step(own, manager, ['run', script], own.socket)
    set(own, { status: 'failed' })
  }

  return {
    state,
    stop,
    async start(folder) {
      const refusal = projectRefusal(folder, home)

      if (refusal) throw new Error(refusal)

      const project = fs.realpathSync(folder)
      const script = startScript(project)

      if (!script) throw new Error('This project does not say how it is started')

      await stop()

      const id = randomBytes(16).toString('hex')
      const pages = path.join(home, 'pages')
      const socket = path.join(pages, `${id.slice(0, 8)}.sock`)

      fs.mkdirSync(pages, { recursive: true, mode: 0o700 })

      const own = {
        id,
        project,
        socket,
        cache: path.join(home, 'project-cache', createHash('sha256').update(project).digest('hex').slice(0, 16)),
        log: '',
        port: null,
        ports: [],
        proxy: pageProxy(socket),
        status: 'starting',
        stopping: new AbortController()
      }

      run = own
      own.proxyPort = await own.proxy.listen()
      own.ended = work(own, script).catch(error => set(own, { log: `${own.log}\n${error.message}`.trim(), status: 'failed' }))
      onChange(state())

      return state()
    },
    /** For the main process only: how the window's locked session reaches the running project. */
    page: id =>
      run?.id === id && run.status === 'running'
        ? { password: run.proxy.password, proxyPort: run.proxyPort, url: `http://localhost:${run.port}/` }
        : null
  }
}

function needsInstall(project) {
  const { dependencies, devDependencies } = JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8'))

  return Object.keys({ ...dependencies, ...devDependencies }).length > 0
}
