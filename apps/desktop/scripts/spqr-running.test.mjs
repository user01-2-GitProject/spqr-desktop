import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, test } from 'vitest'

import { portsIn, projectRunner, startScript } from '../spqr-engine/running.mjs'

const skipSandbox = process.env.SPQR_SKIP_SANDBOX_TESTS === '1'

let root
let project
let runner
let states

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-running-'))
  project = path.join(root, 'project')
  states = []
  fs.mkdirSync(project)
  fs.mkdirSync(path.join(root, 'engine'))
  runner = projectRunner({ home: path.join(root, 'engine'), onChange: state => states.push(state?.status ?? null) })
})

afterEach(async () => {
  await runner.stop()
  fs.rmSync(root, { force: true, recursive: true })
})

const put = (name, text) => fs.writeFileSync(path.join(project, name), text)

const until = async check => {
  for (let i = 0; i < 300; i++) {
    if (check()) return
    await new Promise(resolve => setTimeout(resolve, 50))
  }

  assert.fail(`timed out: ${JSON.stringify(runner.state())}`)
}

const basic = password => ({ 'proxy-authorization': `Basic ${Buffer.from(`spqr:${password}`).toString('base64')}` })

const ask = (port, url, headers = {}) =>
  new Promise((resolve, reject) =>
    http
      .get({ headers, host: '127.0.0.1', path: url, port }, answer => {
        let text = ''

        answer.on('data', piece => (text += piece)).on('end', () => resolve({ status: answer.statusCode, text }))
      })
      .on('error', reject)
  )

test('finds how a project starts, and the ports it names', () => {
  assert.equal(startScript(project), null)
  put('package.json', '{"scripts":{"build":"x","start":"node a.js","dev":"vite"}}')
  assert.equal(startScript(project), 'dev')
  assert.deepEqual(portsIn('  Local: http://localhost:5173/\n listening on port 4000, http://[::]:8080 http://localhost:5173'), [5173, 4000, 8080])
})

test.skipIf(skipSandbox)('a started project answers through its proxy only, reaches nothing of this computer, and stops', async () => {
  const contacts = []
  const host = net.createServer(socket => contacts.push(socket.end()))
  const hostPort = await new Promise(resolve => host.listen(0, '127.0.0.1', () => resolve(host.address().port)))

  put('package.json', '{"scripts":{"dev":"npm run real","real":"node server.mjs"}}')
  put(
    'server.mjs',
    `import http from 'node:http'
     import net from 'node:net'
     const server = http.createServer((req, res) => {
       if (req.url !== '/host') return res.end('hello ' + req.url + ' ' + req.headers['proxy-authorization'])
       net.connect(${hostPort}, '127.0.0.1').on('connect', () => res.end('reached')).on('error', error => res.end(error.code))
     })
     server.on('upgrade', (req, socket) => { socket.write('HTTP/1.1 101 Yes\\r\\n\\r\\n'); socket.pipe(socket) })
     server.listen(4321, 'localhost', () => console.log('Local: http://localhost:4321/'))`
  )

  try {
    const { id } = await runner.start(project)

    assert.equal(runner.page(id), null)
    await until(() => runner.state()?.status === 'running')

    const { password, proxyPort, url } = runner.page(id)
    const allowed = basic(password)

    assert.equal(url, 'http://localhost:4321/')
    assert.equal(runner.page('other'), null)
    assert.equal(JSON.stringify(runner.state()).includes(password), false)
    assert.deepEqual(await ask(proxyPort, `${url}a?b`, allowed), { status: 200, text: 'hello /a?b undefined' })
    assert.equal((await ask(proxyPort, url)).status, 407)
    assert.equal((await ask(proxyPort, url, basic('wrong'))).status, 407)
    assert.equal((await ask(proxyPort, '/', allowed)).status, 403)
    assert.equal((await ask(proxyPort, 'http://example.com/', allowed)).status, 403)
    assert.equal((await ask(proxyPort, `http://localhost:${hostPort}/`, allowed)).status, 502)
    assert.equal((await ask(proxyPort, `${url}host`, allowed)).text, 'ECONNREFUSED')

    const live = net.connect(proxyPort, '127.0.0.1')
    let heard = ''

    live.on('data', piece => (heard += piece))
    live.write(`CONNECT localhost:4321 HTTP/1.1\r\nHost: localhost:4321\r\nProxy-Authorization: ${allowed['proxy-authorization']}\r\n\r\n`)
    await until(() => heard.includes('Connected'))
    live.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
    await until(() => heard.includes('101 Yes'))
    live.write('echo')
    await until(() => heard.endsWith('echo'))

    await runner.stop()
    assert.equal(runner.page(id), null)
    await assert.rejects(ask(proxyPort, url, allowed))
    assert.deepEqual(contacts, [])
    assert.deepEqual(fs.readdirSync(path.join(root, 'engine', 'pages')), [])
    assert.deepEqual(fs.readdirSync(project).sort(), ['package.json', 'server.mjs'])
  } finally {
    host.close()
  }
}, 40_000)

test.skipIf(skipSandbox)('a project that ends by itself says so and keeps its last words', async () => {
  put('package.json', '{"scripts":{"start":"node -e \\"console.error(\'no such thing\'); process.exit(3)\\""}}')
  await runner.start(project)
  await until(() => runner.state()?.status === 'failed')
  assert.match(runner.state().log, /no such thing/)
  assert.deepEqual([...new Set(states)], ['starting', 'failed'])
}, 40_000)
