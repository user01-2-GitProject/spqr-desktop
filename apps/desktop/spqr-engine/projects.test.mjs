// Projects and settings survive restart.  Run: node --test spqr-engine/projects.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { WebSocket } from 'ws'

import { prepareUndo, setHistoryHome } from './history.mjs'
import { startSpqrEngine } from './server.mjs'

function gitIn(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
}

function makeRepo(dir, branch = 'main') {
  fs.mkdirSync(dir, { recursive: true })
  gitIn(dir, ['init', '-q', '-b', branch])
  gitIn(dir, ['config', 'user.email', 'test@example.com'])
  gitIn(dir, ['config', 'user.name', 'Test'])
  gitIn(dir, ['config', 'commit.gpgsign', 'false'])
  gitIn(dir, ['commit', '-q', '--allow-empty', '-m', 'init'])
  return gitIn(dir, ['rev-parse', 'HEAD'])
}

function sessionRow(n, extra = {}) {
  return {
    stored: `sess_${n}`,
    title: `s${n}`,
    cwd: '/tmp',
    brain: 'opencode',
    model: null,
    messages: [{ role: 'user', content: `hi ${n}`, row: n, at: n }],
    resume: null,
    started: n,
    lastActive: n,
    access: 'read_only',
    ...extra
  }
}

async function rpcCall(engine, method, params = {}) {
  const ws = new WebSocket(engine.wsUrl)
  await new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })
  const id = 1
  const msg = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 5000)
    ws.on('message', data => {
      const m = JSON.parse(String(data))
      if (m.method === 'event' && m.params?.type === 'gateway.ready') return
      if (m.id === id) {
        clearTimeout(timer)
        resolve(m)
      }
    })
    ws.once('error', err => { clearTimeout(timer); reject(err) })
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
  })
  ws.close()
  if (msg.error) {
    const err = new Error(msg.error.message)
    err.code = msg.error.code
    throw err
  }
  return msg.result
}

async function httpJson(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(options.headers || {}),
      authorization: `Bearer ${token}`
    }
  })
  const text = await res.text()
  let body
  try { body = JSON.parse(text) } catch { body = text }
  return { status: res.status, body }
}

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-projects-'))
}

test('projects and settings survive restart on the same home', async () => {
  const home = tmpHome()
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-proj-'))
  const engine1 = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const created = await rpcCall(engine1, 'projects.create', { name: 'Mine', folders: [projectDir], use: true })
    assert.equal(created.project.name, 'Mine')
    assert.equal(created.project.primary_path, fs.realpathSync(projectDir))

    const listed = await rpcCall(engine1, 'projects.list', {})
    assert.equal(listed.projects.length, 1)
    assert.equal(listed.active_id, created.project.id)

    const switched = await rpcCall(engine1, 'projects.set_active', { id: created.project.id })
    assert.equal(switched.active_id, created.project.id)

    const saved = await httpJson(`${engine1.baseUrl}/api/config`, engine1.token, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { model: 'gpt-test', display: { theme: 'dark' } } })
    })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.ok, true)

    const readBack = await httpJson(`${engine1.baseUrl}/api/config`, engine1.token)
    assert.equal(readBack.status, 200)
    assert.equal(readBack.body.model, 'gpt-test')
    assert.equal(readBack.body.display.theme, 'dark')
    assert.equal(readBack.body.toolsets[0], 'hermes-cli')
  } finally {
    await engine1.close()
  }

  const engine2 = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const listed = await rpcCall(engine2, 'projects.list', {})
    assert.equal(listed.projects.length, 1)
    assert.equal(listed.projects[0].name, 'Mine')
    assert.equal(listed.active_id, listed.projects[0].id)
    assert.equal(listed.projects[0].folders[0].path, fs.realpathSync(projectDir))

    const readBack = await httpJson(`${engine2.baseUrl}/api/config`, engine2.token)
    assert.equal(readBack.body.model, 'gpt-test')
    assert.equal(readBack.body.display.theme, 'dark')
    assert.equal(readBack.body.toolsets[0], 'hermes-cli')
  } finally {
    await engine2.close()
  }
})

test('removing a project forgets it but leaves its files in place', async () => {
  const home = tmpHome()
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-proj-'))
  const marker = path.join(projectDir, 'keep.txt')
  fs.writeFileSync(marker, 'important')

  const engine = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const created = await rpcCall(engine, 'projects.create', { name: 'Keep', folders: [projectDir], use: true })
    const afterDelete = await rpcCall(engine, 'projects.delete', { id: created.project.id })
    assert.equal(afterDelete.projects.length, 0)
    assert.equal(afterDelete.active_id, null)
    assert.equal(fs.existsSync(marker), true)
    assert.equal(fs.readFileSync(marker, 'utf8'), 'important')
  } finally {
    await engine.close()
  }
})

test('missing project folder does not break list and remove still works', async () => {
  const home = tmpHome()
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-proj-'))
  const engine1 = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  let id
  try {
    const created = await rpcCall(engine1, 'projects.create', { name: 'Gone', folders: [projectDir], use: true })
    id = created.project.id
  } finally {
    await engine1.close()
  }

  fs.rmSync(projectDir, { recursive: true, force: true })
  const engine2 = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const listed = await rpcCall(engine2, 'projects.list', {})
    assert.equal(listed.projects.length, 1)
    assert.equal(listed.projects[0].id, id)
    assert.equal(listed.projects[0].unusable, 'missing')
    assert.equal(listed.active_id, null)
    assert.equal(listed.projects[0].primary_path, projectDir)

    const removed = await rpcCall(engine2, 'projects.delete', { id })
    assert.equal(removed.projects.length, 0)
  } finally {
    await engine2.close()
  }
})

test('corrupt config is set aside and defaults still load', async () => {
  const home = tmpHome()
  const configFile = path.join(home, 'config.json')
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(configFile, '{not json')

  const engine = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const readBack = await httpJson(`${engine.baseUrl}/api/config`, engine.token)
    assert.equal(readBack.status, 200)
    assert.equal(readBack.body.model, '')
    assert.equal(readBack.body.toolsets[0], 'hermes-cli')

    const files = fs.readdirSync(home)
    assert.ok(files.some(f => f.startsWith('config.json.corrupt-')))
  } finally {
    await engine.close()
  }
})

test('config save validates auth, shape, prototype keys, and size', async () => {
  const home = tmpHome()
  const engine = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const noAuth = await httpJson(`${engine.baseUrl}/api/config`, 'bad', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { model: 'x' } })
    })
    assert.equal(noAuth.status, 401)

    const badProto = await httpJson(`${engine.baseUrl}/api/config`, engine.token, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: '{"config":{"__proto__":{"polluted":true}}}'
    })
    assert.equal(badProto.status, 400)

    const tooBig = await httpJson(`${engine.baseUrl}/api/config`, engine.token, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { blob: 'x'.repeat(1024 * 1024 + 10) } })
    })
    assert.equal(tooBig.status, 413)

    const badShape = await httpJson(`${engine.baseUrl}/api/config`, engine.token, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: [] })
    })
    assert.equal(badShape.status, 400)

    const ok = await httpJson(`${engine.baseUrl}/api/config`, engine.token, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { model: 'ok' } })
    })
    assert.equal(ok.status, 200)
    const mode = fs.statSync(path.join(home, 'config.json')).mode & 0o777
    assert.equal(mode, 0o600)
  } finally {
    await engine.close()
  }
})

test('config PUT merges onto saved config across pages and survives restart', async () => {
  const home = tmpHome()
  const engine1 = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const first = await httpJson(`${engine1.baseUrl}/api/config`, engine1.token, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { model: 'm-one' } })
    })
    assert.equal(first.status, 200)

    const second = await httpJson(`${engine1.baseUrl}/api/config`, engine1.token, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { display: { theme: 'light' }, agent: { max_turns: 5 } } })
    })
    assert.equal(second.status, 200)

    const readBack = await httpJson(`${engine1.baseUrl}/api/config`, engine1.token)
    assert.equal(readBack.body.model, 'm-one')
    assert.equal(readBack.body.display.theme, 'light')
    assert.equal(readBack.body.agent.max_turns, 5)
    assert.equal(readBack.body.toolsets[0], 'hermes-cli')

    for (const method of ['PATCH', 'POST', 'DELETE']) {
      const res = await httpJson(`${engine1.baseUrl}/api/config`, engine1.token, {
        method,
        headers: { 'content-type': 'application/json' },
        body: method === 'DELETE' ? undefined : JSON.stringify({ model: 'nope' })
      })
      assert.equal(res.status, 404, `${method} /api/config must not exist`)
    }
  } finally {
    await engine1.close()
  }

  const engine2 = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const readBack = await httpJson(`${engine2.baseUrl}/api/config`, engine2.token)
    assert.equal(readBack.body.model, 'm-one')
    assert.equal(readBack.body.display.theme, 'light')
    assert.equal(readBack.body.agent.max_turns, 5)
    assert.equal(readBack.body.toolsets[0], 'hermes-cli')
  } finally {
    await engine2.close()
  }
})

test('config without defaults returns only saved values and survives restart', async () => {
  const home = tmpHome()
  const engine1 = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const empty = await httpJson(`${engine1.baseUrl}/api/config?include_defaults=false`, engine1.token)
    assert.equal(empty.status, 200)
    assert.deepEqual(empty.body, {})

    const saved = await httpJson(`${engine1.baseUrl}/api/config`, engine1.token, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { display: { language: 'en' } } })
    })
    assert.equal(saved.status, 200)

    const onlySaved = await httpJson(`${engine1.baseUrl}/api/config?include_defaults=false`, engine1.token)
    assert.deepEqual(onlySaved.body, { display: { language: 'en' } })

    const withDefaults = await httpJson(`${engine1.baseUrl}/api/config`, engine1.token)
    assert.equal(withDefaults.body.display.language, 'en')
    assert.equal(withDefaults.body.toolsets[0], 'hermes-cli')
  } finally {
    await engine1.close()
  }

  const engine2 = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const onlySaved = await httpJson(`${engine2.baseUrl}/api/config?include_defaults=false`, engine2.token)
    assert.deepEqual(onlySaved.body, { display: { language: 'en' } })
  } finally {
    await engine2.close()
  }
})

test('config save rejects unsafe keys nested inside arrays', async () => {
  const home = tmpHome()
  const engine = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const nested = await httpJson(`${engine.baseUrl}/api/config`, engine.token, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: '{"config":{"items":[{"__proto__":{"polluted":true}}]}}'
    })
    assert.equal(nested.status, 400)

    const nestedCtor = await httpJson(`${engine.baseUrl}/api/config`, engine.token, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: '{"config":{"items":[{"constructor":{"prototype":{"polluted":true}}}]}}'
    })
    assert.equal(nestedCtor.status, 400)
    assert.equal(Object.prototype.polluted, undefined)

    const ok = await httpJson(`${engine.baseUrl}/api/config`, engine.token, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { items: [{ name: 'safe' }] } })
    })
    assert.equal(ok.status, 200)
  } finally {
    await engine.close()
  }
})

test('corrupt projects.json is set aside and defaults still load', async () => {
  const home = tmpHome()
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(path.join(home, 'projects.json'), '{not json')

  const engine = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const listed = await rpcCall(engine, 'projects.list', {})
    assert.deepEqual(listed, { projects: [], active_id: null })
    const files = fs.readdirSync(home)
    assert.ok(files.some(f => f.startsWith('projects.json.corrupt-')))
  } finally {
    await engine.close()
  }
})

test('a folder already in a project is rejected through a symlink', async () => {
  const home = tmpHome()
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-sym-'))
  const real = path.join(base, 'real')
  const link = path.join(base, 'link')
  fs.mkdirSync(real)
  fs.symlinkSync(real, link, 'dir')

  const engine = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const first = await rpcCall(engine, 'projects.create', { name: 'First', folders: [real] })
    await assert.rejects(
      rpcCall(engine, 'projects.create', { name: 'Second', folders: [link] }),
      /already in a project/
    )
    for (const cwd of [link, `${real}/`]) {
      const owner = await rpcCall(engine, 'projects.for_cwd', { cwd })
      assert.equal(owner.project.id, first.project.id)
      assert.equal(owner.folder, real)
    }
    fs.mkdirSync(path.join(real, 'nested'))
    const nested = await rpcCall(engine, 'projects.for_cwd', { cwd: path.join(link, 'nested') })
    assert.equal(nested.project.id, first.project.id)
    assert.equal(nested.folder, null)
    assert.deepEqual(await rpcCall(engine, 'projects.for_cwd', { cwd: base }), { project: null, folder: null })
    const added = await rpcCall(engine, 'projects.add_folder', { id: first.project.id, path: link })
    assert.equal(added.project.folders.length, 1)
  } finally {
    await engine.close()
  }
})

test('git routes reject symlink, dotdot, relative and prefix paths', async () => {
  const home = tmpHome()
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-gitdirs-'))
  const projectDir = path.join(base, 'proj')
  const outsideDir = path.join(base, 'outside')
  const prefixDir = path.join(base, 'proj-other')
  const subDir = path.join(projectDir, 'sub')
  const linkDir = path.join(projectDir, 'link')
  const filePath = path.join(projectDir, 'file.txt')

  makeRepo(projectDir, 'main')
  makeRepo(outsideDir, 'main')
  makeRepo(prefixDir, 'main')
  fs.mkdirSync(subDir)
  fs.writeFileSync(filePath, 'x')
  fs.symlinkSync(outsideDir, linkDir, 'dir')

  const engine = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    await rpcCall(engine, 'projects.create', { name: 'Proj', folders: [projectDir], use: true })
    const get = p => httpJson(`${engine.baseUrl}${p}`, engine.token)
    const rejected = [
      linkDir,
      `${projectDir}/../outside`,
      path.relative(process.cwd(), projectDir) || '.',
      prefixDir,
      filePath
    ]
    for (const dir of rejected) {
      const encoded = encodeURIComponent(dir)
      const status = await get(`/api/git/status?path=${encoded}`)
      assert.equal(status.body.ok, false, `status must reject ${dir}`)
      assert.equal(status.body.repo, false)
      const worktrees = await get(`/api/git/worktrees?path=${encoded}`)
      assert.deepEqual(worktrees.body.worktrees, [], `worktrees must reject ${dir}`)
      const rev = await get(`/api/git/review/rev-parse?path=${encoded}&ref=HEAD`)
      assert.equal(rev.body.sha, null, `rev-parse must reject ${dir}`)
    }

    const sub = await get(`/api/git/status?path=${encodeURIComponent(subDir)}`)
    assert.equal(sub.body.ok, true)
    assert.equal(sub.body.repo, true)
  } finally {
    await engine.close()
  }
})

test('rev-parse rejects option refs and unsafe characters and returns a bare sha', async () => {
  const home = tmpHome()
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-rev-'))
  const head = makeRepo(repoDir, 'main')

  const engine = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    await rpcCall(engine, 'projects.create', { name: 'Repo', folders: [repoDir], use: true })
    const encoded = encodeURIComponent(repoDir)
    const rev = ref =>
      httpJson(
        `${engine.baseUrl}/api/git/review/rev-parse?path=${encoded}${ref === null ? '' : `&ref=${encodeURIComponent(ref)}`}`,
        engine.token
      )

    const defaultRev = await rev(null)
    assert.equal(defaultRev.body.sha, head)

    for (const bad of ['--show-toplevel', '-n', 'HEAD --all', 'HEAD\n', 'HEAD\t', 'HEAD\r']) {
      const res = await rev(bad)
      assert.equal(res.body.sha, null, `ref ${JSON.stringify(bad)} must be refused`)
    }

    const commitish = await rev('HEAD^{commit}')
    assert.equal(commitish.body.sha, head)
    assert.match(commitish.body.sha, /^[0-9a-f]{40}$/)
  } finally {
    await engine.close()
  }
})

test('git routes ignore fsmonitor and clean filters from the repository config', async () => {
  const home = tmpHome()
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-hooks-'))
  const repoDir = path.join(base, 'repo')
  fs.mkdirSync(repoDir)
  makeRepo(repoDir, 'main')

  fs.writeFileSync(path.join(repoDir, 'f.txt'), 'xxxx\n')
  fs.writeFileSync(path.join(repoDir, 'g.txt'), 'gggg\n')
  fs.writeFileSync(path.join(repoDir, '.gitattributes'), 'f.txt filter=evil\ng.txt filter=proc\n')
  gitIn(repoDir, ['add', '.gitattributes', 'f.txt', 'g.txt'])
  gitIn(repoDir, ['commit', '-q', '-m', 'files'])

  const fsmonitorMarker = path.join(base, 'fsmonitor-ran')
  const fsmonitorScript = path.join(base, 'fsmonitor.sh')
  fs.writeFileSync(fsmonitorScript, `#!/bin/sh\ntouch "${fsmonitorMarker}"\nexit 0\n`, { mode: 0o755 })
  gitIn(repoDir, ['config', 'core.fsmonitor', fsmonitorScript])

  const hookMarker = path.join(base, 'hook-ran')
  const hooksDir = path.join(base, 'hooks')
  fs.mkdirSync(hooksDir)
  fs.writeFileSync(path.join(hooksDir, 'post-index-change'), `#!/bin/sh\ntouch "${hookMarker}"\n`, { mode: 0o755 })
  gitIn(repoDir, ['config', 'core.hooksPath', hooksDir])

  const cleanMarker = path.join(base, 'clean-ran')
  const cleanScript = path.join(base, 'clean.sh')
  fs.writeFileSync(cleanScript, `#!/bin/sh\ntouch "${cleanMarker}"\ncat\n`, { mode: 0o755 })
  gitIn(repoDir, ['config', 'filter.evil.clean', cleanScript])
  gitIn(repoDir, ['config', 'filter.evil.required', 'true'])

  const processMarker = path.join(base, 'process-ran')
  const processScript = path.join(base, 'process.sh')
  fs.writeFileSync(processScript, `#!/bin/sh\ntouch "${processMarker}"\nexit 1\n`, { mode: 0o755 })
  gitIn(repoDir, ['config', 'filter.proc.process', processScript])

  fs.writeFileSync(path.join(repoDir, 'f.txt'), 'yyyy\n')
  fs.writeFileSync(path.join(repoDir, 'g.txt'), 'hhhh\n')

  const engine = await startSpqrEngine({ home, cwd: repoDir, port: 0, logUnknown: false })
  try {
    await rpcCall(engine, 'projects.create', { name: 'Repo', folders: [repoDir], use: true })
    const encoded = encodeURIComponent(repoDir)

    const status = await httpJson(`${engine.baseUrl}/api/git/status?path=${encoded}`, engine.token)
    assert.equal(status.body.ok, true)
    assert.equal(status.body.repo, true)

    const worktrees = await httpJson(`${engine.baseUrl}/api/git/worktrees?path=${encoded}`, engine.token)
    assert.equal(worktrees.body.worktrees.length, 1)

    const rev = await httpJson(`${engine.baseUrl}/api/git/review/rev-parse?path=${encoded}&ref=HEAD`, engine.token)
    assert.match(rev.body.sha, /^[0-9a-f]{40}$/)

    await httpJson(`${engine.baseUrl}/api/fs/default-cwd`, engine.token)
    await rpcCall(engine, 'projects.tree', {})

    assert.equal(fs.existsSync(fsmonitorMarker), false, 'core.fsmonitor must not run')
    assert.equal(fs.existsSync(hookMarker), false, 'core.hooksPath must be overridden')
    assert.equal(fs.existsSync(cleanMarker), false, 'clean filter must not run')
    assert.equal(fs.existsSync(processMarker), false, 'process filter must not run')
  } finally {
    await engine.close()
  }
})

test('git routes refuse an unknown filter driver name but honour included filter config', async () => {
  const home = tmpHome()
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-filter-names-'))
  const marker = path.join(base, 'filter-ran')
  const script = path.join(base, 'clean.sh')
  fs.writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\ncat\n`, { mode: 0o755 })

  const oddRepo = path.join(base, 'odd')
  makeRepo(oddRepo, 'main')
  fs.writeFileSync(path.join(oddRepo, 'f.txt'), 'xxxx\n')
  fs.writeFileSync(path.join(oddRepo, '.gitattributes'), 'f.txt filter=bad@name\n')
  gitIn(oddRepo, ['add', '.'])
  gitIn(oddRepo, ['commit', '-q', '-m', 'files'])
  gitIn(oddRepo, ['config', 'filter.bad@name.clean', script])
  gitIn(oddRepo, ['config', 'filter.bad@name.required', 'true'])
  fs.writeFileSync(path.join(oddRepo, 'f.txt'), 'yyyy\n')

  const includedRepo = path.join(base, 'included')
  makeRepo(includedRepo, 'main')
  fs.writeFileSync(path.join(includedRepo, 'f.txt'), 'xxxx\n')
  fs.writeFileSync(path.join(includedRepo, '.gitattributes'), 'f.txt filter=evil\n')
  gitIn(includedRepo, ['add', '.'])
  gitIn(includedRepo, ['commit', '-q', '-m', 'files'])
  const includedConfig = path.join(base, 'included.gitconfig')
  fs.writeFileSync(includedConfig, `[filter "evil"]\n\tclean = ${script}\n\trequired = true\n`)
  gitIn(includedRepo, ['config', 'include.path', includedConfig])
  fs.writeFileSync(path.join(includedRepo, 'f.txt'), 'yyyy\n')

  const engine = await startSpqrEngine({ home, cwd: includedRepo, port: 0, logUnknown: false })
  try {
    await rpcCall(engine, 'projects.create', { name: 'Odd', folders: [oddRepo] })
    await rpcCall(engine, 'projects.create', { name: 'Included', folders: [includedRepo] })

    const oddStatus = await httpJson(`${engine.baseUrl}/api/git/status?path=${encodeURIComponent(oddRepo)}`, engine.token)
    assert.equal(oddStatus.body.ok, false)
    assert.equal(oddStatus.body.repo, false)
    const oddRev = await httpJson(
      `${engine.baseUrl}/api/git/review/rev-parse?path=${encodeURIComponent(oddRepo)}&ref=HEAD`,
      engine.token
    )
    assert.equal(oddRev.body.sha, null)

    const includedStatus = await httpJson(
      `${engine.baseUrl}/api/git/status?path=${encodeURIComponent(includedRepo)}`,
      engine.token
    )
    assert.equal(includedStatus.body.ok, true)
    assert.equal(includedStatus.body.repo, true)

    assert.equal(fs.existsSync(marker), false, 'filters from repo or included config must not run')
  } finally {
    await engine.close()
  }
})

test('git status ignores a submodule repository filter configuration', async () => {
  const home = tmpHome()
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-submodule-'))
  const subRepo = path.join(base, 'sub-origin')
  const parentRepo = path.join(base, 'parent')
  makeRepo(subRepo, 'main')
  fs.writeFileSync(path.join(subRepo, 'f.txt'), 'xxxx\n')
  fs.writeFileSync(path.join(subRepo, '.gitattributes'), 'f.txt filter=evil\n')
  gitIn(subRepo, ['add', '.'])
  gitIn(subRepo, ['commit', '-q', '-m', 'files'])

  makeRepo(parentRepo, 'main')
  gitIn(parentRepo, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', subRepo, 'sub'])
  gitIn(parentRepo, ['commit', '-q', '-m', 'submodule'])

  const marker = path.join(base, 'submodule-filter-ran')
  const script = path.join(base, 'clean.sh')
  fs.writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\ncat\n`, { mode: 0o755 })
  const subDir = path.join(parentRepo, 'sub')
  gitIn(subDir, ['config', 'filter.evil.clean', script])
  gitIn(subDir, ['config', 'filter.evil.required', 'true'])
  fs.writeFileSync(path.join(subDir, 'f.txt'), 'yyyy\n')

  const engine = await startSpqrEngine({ home, cwd: parentRepo, port: 0, logUnknown: false })
  try {
    await rpcCall(engine, 'projects.create', { name: 'Parent', folders: [parentRepo], use: true })
    const status = await httpJson(
      `${engine.baseUrl}/api/git/status?path=${encodeURIComponent(parentRepo)}`,
      engine.token
    )
    assert.equal(status.body.ok, true)
    assert.equal(status.body.repo, true)
    assert.equal(fs.existsSync(marker), false, 'submodule clean filter must not run')
  } finally {
    await engine.close()
  }
})

test('git routes do not lazily fetch missing objects from a partial clone', async () => {
  const home = tmpHome()
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-partial-'))
  const repoDir = path.join(base, 'repo')
  const remoteDir = path.join(base, 'remote')
  makeRepo(repoDir, 'main')
  fs.writeFileSync(path.join(repoDir, 'a.txt'), 'a\n')
  gitIn(repoDir, ['add', 'a.txt'])
  gitIn(repoDir, ['commit', '-q', '-m', 'a'])
  const head = gitIn(repoDir, ['rev-parse', 'HEAD'])
  gitIn(base, ['clone', '-q', '--bare', repoDir, remoteDir])

  const marker = path.join(base, 'lazy-fetch-ran')
  const uploadpack = path.join(base, 'uploadpack.sh')
  fs.writeFileSync(uploadpack, `#!/bin/sh\ntouch "${marker}"\nexit 1\n`, { mode: 0o755 })
  gitIn(repoDir, ['config', 'extensions.partialClone', 'origin'])
  gitIn(repoDir, ['config', 'remote.origin.promisor', 'true'])
  gitIn(repoDir, ['config', 'remote.origin.url', remoteDir])
  gitIn(repoDir, ['config', 'remote.origin.uploadpack', uploadpack])
  fs.rmSync(path.join(repoDir, '.git', 'objects', head.slice(0, 2), head.slice(2)))

  const engine = await startSpqrEngine({ home, cwd: repoDir, port: 0, logUnknown: false })
  try {
    await rpcCall(engine, 'projects.create', { name: 'Partial', folders: [repoDir], use: true })
    const encoded = encodeURIComponent(repoDir)
    const status = await httpJson(`${engine.baseUrl}/api/git/status?path=${encoded}`, engine.token)
    assert.equal(status.status, 200)
    const rev = await httpJson(
      `${engine.baseUrl}/api/git/review/rev-parse?path=${encoded}&ref=${encodeURIComponent('HEAD^{commit}')}`,
      engine.token
    )
    assert.equal(rev.status, 200)
    assert.equal(rev.body.sha, null)
    assert.equal(fs.existsSync(marker), false, 'lazy fetch must not run')
  } finally {
    await engine.close()
  }
})

test('git routes refuse an empty filter driver name', async () => {
  const home = tmpHome()
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-empty-filter-'))
  const repoDir = path.join(base, 'repo')
  makeRepo(repoDir, 'main')
  fs.writeFileSync(path.join(repoDir, 'f.txt'), 'xxxx\n')
  fs.writeFileSync(path.join(repoDir, '.gitattributes'), 'f.txt filter=\n')
  gitIn(repoDir, ['add', '.'])
  gitIn(repoDir, ['commit', '-q', '-m', 'files'])

  const marker = path.join(base, 'empty-filter-ran')
  const script = path.join(base, 'clean.sh')
  fs.writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\ncat\n`, { mode: 0o755 })
  gitIn(repoDir, ['config', 'filter..clean', script])
  gitIn(repoDir, ['config', 'filter..required', 'true'])
  fs.writeFileSync(path.join(repoDir, 'f.txt'), 'yyyy\n')

  const engine = await startSpqrEngine({ home, cwd: repoDir, port: 0, logUnknown: false })
  try {
    await rpcCall(engine, 'projects.create', { name: 'Repo', folders: [repoDir], use: true })
    const encoded = encodeURIComponent(repoDir)
    const status = await httpJson(`${engine.baseUrl}/api/git/status?path=${encoded}`, engine.token)
    assert.equal(status.body.ok, false)
    assert.equal(status.body.repo, false)
    const rev = await httpJson(`${engine.baseUrl}/api/git/review/rev-parse?path=${encoded}&ref=HEAD`, engine.token)
    assert.equal(rev.body.sha, null)
    assert.equal(fs.existsSync(marker), false, 'empty-name filter must not run')
  } finally {
    await engine.close()
  }
})

test('rev-parse rejects an invalid ref before calling git', async () => {
  const home = tmpHome()
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-ref-'))
  makeRepo(repoDir, 'main')
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-git-wrap-'))
  const calls = path.join(binDir, 'calls.log')
  fs.writeFileSync(
    path.join(binDir, 'git'),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> "${calls}"\nexec "${realGit}" "$@"\n`,
    { mode: 0o755 }
  )

  const engine = await startSpqrEngine({ home, cwd: repoDir, port: 0, logUnknown: false })
  const oldPath = process.env.PATH
  try {
    await rpcCall(engine, 'projects.create', { name: 'Repo', folders: [repoDir], use: true })
    process.env.PATH = `${binDir}:${oldPath}`
    const res = await httpJson(
      `${engine.baseUrl}/api/git/review/rev-parse?path=${encodeURIComponent(repoDir)}&ref=${encodeURIComponent('--show-toplevel')}`,
      engine.token
    )
    assert.equal(res.body.sha, null)
    assert.equal(fs.existsSync(calls), false, 'invalid ref must be rejected before git runs')
  } finally {
    process.env.PATH = oldPath
    await engine.close()
  }
})

test('projects.tree honours preview_limit, scoped ids, symlinked sessions and git lanes', async () => {
  const home = tmpHome()
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-tree-'))
  const repoDir = path.join(base, 'repo')
  const plainDir = path.join(base, 'plain')
  const repoLink = path.join(base, 'repo-link')
  makeRepo(repoDir, 'work')
  fs.mkdirSync(plainDir)
  fs.symlinkSync(repoDir, repoLink, 'dir')

  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(path.join(home, 'sessions.json'), JSON.stringify({
    version: 1,
    sessions: [
      sessionRow(1, { cwd: repoLink, lastActive: 4 }),
      sessionRow(2, { cwd: repoLink, lastActive: 3 }),
      sessionRow(3, { cwd: repoLink, lastActive: 2 }),
      sessionRow(4, { cwd: plainDir, lastActive: 1 })
    ]
  }))

  const engine = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const created = await rpcCall(engine, 'projects.create', {
      name: 'Both',
      folders: [repoDir, plainDir],
      use: true
    })
    const realRepo = fs.realpathSync(repoDir)
    const realPlain = fs.realpathSync(plainDir)

    const two = await rpcCall(engine, 'projects.tree', { preview_limit: 2 })
    assert.equal(two.projects.length, 1)
    const project = two.projects[0]
    assert.equal(project.id, created.project.id)
    assert.equal(project.sessionCount, 4)
    assert.equal(project.previewSessions.length, 2)
    assert.deepEqual(project.previewSessions.map(s => s.id), ['sess_1', 'sess_2'])
    assert.deepEqual([...two.scoped_session_ids].sort(), ['sess_1', 'sess_2', 'sess_3', 'sess_4'])

    const repo = project.repos.find(r => r.path === realRepo)
    assert.ok(repo)
    assert.equal(repo.sessionCount, 3)
    const main = repo.groups.find(g => g.isMain)
    assert.ok(main)
    assert.equal(main.isGit, true)
    assert.equal(main.label, 'work')
    assert.equal(main.path, realRepo)

    const plain = project.repos.find(r => r.path === realPlain)
    assert.ok(plain)
    const plainMain = plain.groups.find(g => g.isMain)
    assert.ok(plainMain)
    assert.equal(plainMain.isGit, false)

    const one = await rpcCall(engine, 'projects.tree', { preview_limit: 0 })
    assert.equal(one.projects[0].previewSessions.length, 1)

    const many = await rpcCall(engine, 'projects.tree', { preview_limit: 5000 })
    assert.equal(many.projects[0].previewSessions.length, 4)
  } finally {
    await engine.close()
  }
})

test('projects.tree handles a project whose folder went missing', async () => {
  const home = tmpHome()
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-tree-missing-'))
  const engine1 = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  let id
  try {
    const created = await rpcCall(engine1, 'projects.create', { name: 'Gone', folders: [projectDir], use: true })
    id = created.project.id
  } finally {
    await engine1.close()
  }

  fs.rmSync(projectDir, { recursive: true, force: true })
  fs.writeFileSync(path.join(home, 'sessions.json'), JSON.stringify({
    version: 1,
    sessions: [sessionRow(1, { cwd: projectDir, lastActive: 5 })]
  }))

  const engine2 = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const tree = await rpcCall(engine2, 'projects.tree', { preview_limit: 3 })
    const [project, ...rest] = tree.projects.filter(p => !p.isNoProject)
    assert.deepEqual(rest, [])
    assert.equal(project.id, id)
    assert.equal(project.unusable, 'missing')
    assert.deepEqual(project.previewSessions.map(s => s.id), ['sess_1'])
  } finally {
    await engine2.close()
  }
})

test('a chat belongs to one project, the closest one, and chats outside every project stay reachable', async () => {
  const home = tmpHome()
  const outer = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-nested-')))
  const inner = path.join(outer, 'inner')
  fs.mkdirSync(inner)
  fs.writeFileSync(path.join(home, 'sessions.json'), JSON.stringify({
    version: 1,
    sessions: [
      sessionRow(1, { stored: 'nest_1', cwd: outer, lastActive: 3 }),
      sessionRow(2, { stored: 'nest_2', cwd: inner, lastActive: 2 }),
      sessionRow(3, { stored: 'nest_3', cwd: `${outer}-elsewhere`, lastActive: 1 })
    ]
  }))

  const engine = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    const a = await rpcCall(engine, 'projects.create', { name: 'Outer', folders: [outer] })
    const b = await rpcCall(engine, 'projects.create', { name: 'Inner', folders: [inner] })
    const chats = tree => Object.fromEntries(tree.projects.map(p => [p.id, p.sessionIds.filter(id => id.startsWith('nest_'))]))

    assert.deepEqual(chats(await rpcCall(engine, 'projects.tree')), {
      [a.project.id]: ['nest_1'],
      [b.project.id]: ['nest_2'],
      __no_project__: ['nest_3']
    })

    await rpcCall(engine, 'projects.delete', { id: a.project.id })
    const after = await rpcCall(engine, 'projects.tree')
    assert.deepEqual(chats(after), { [b.project.id]: ['nest_2'], __no_project__: ['nest_1', 'nest_3'] })
    assert.equal(after.projects.at(-1).isNoProject, true)
    assert.deepEqual(after.scoped_session_ids.filter(id => id.startsWith('nest_')), ['nest_2'])
  } finally {
    await engine.close()
  }
})

test('a folder agents may not use is refused as a project, with the reason', async () => {
  const home = tmpHome()
  const engine = await startSpqrEngine({ home, cwd: process.cwd(), port: 0, logUnknown: false })
  try {
    for (const folder of [os.homedir(), '/', '/usr/share']) {
      await assert.rejects(rpcCall(engine, 'projects.create', { name: 'No', folders: [folder] }), /whole home folder, disk or system folders/)
    }
    await assert.rejects(rpcCall(engine, 'projects.create', { name: 'No', folders: [home] }), /where logins and settings are kept/)
    assert.deepEqual((await rpcCall(engine, 'projects.list')).projects, [])
  } finally {
    await engine.close()
  }
})

test('every new HTTP route requires the token', async () => {
  const home = tmpHome()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-auth-'))
  makeRepo(dir, 'main')
  const engine = await startSpqrEngine({ home, cwd: dir, port: 0, logUnknown: false })
  try {
    const encoded = encodeURIComponent(dir)
    const routes = [
      ['GET', '/api/config'],
      ['GET', '/api/config/defaults'],
      ['PUT', '/api/config'],
      ['GET', `/api/git/status?path=${encoded}`],
      ['GET', `/api/git/worktrees?path=${encoded}`],
      ['GET', `/api/git/review/rev-parse?path=${encoded}&ref=HEAD`]
    ]
    for (const [method, route] of routes) {
      const res = await httpJson(`${engine.baseUrl}${route}`, 'wrong', {
        method,
        headers: { 'content-type': 'application/json' },
        body: method === 'PUT' ? JSON.stringify({ config: { model: 'x' } }) : undefined
      })
      assert.equal(res.status, 401, `${method} ${route} must require the token`)
      const unauth = await fetch(`${engine.baseUrl}${route}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: method === 'PUT' ? JSON.stringify({ config: { model: 'x' } }) : undefined
      })
      assert.equal(unauth.status, 401, `${method} ${route} without auth must fail`)
    }
  } finally {
    await engine.close()
  }
})

test('a stored project in a folder that is refused now stays listed, but is not used until it is allowed', async t => {
  const home = tmpHome()
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-old-home-'))
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-default-'))
  const project = { id: 'p_old', name: 'Old', primary_path: folder, folders: [{ path: folder, is_primary: true }] }
  fs.writeFileSync(path.join(home, 'projects.json'), JSON.stringify({ version: 1, active_id: 'p_old', projects: [project] }))
  fs.writeFileSync(path.join(home, 'sessions.json'), JSON.stringify({ version: 1, sessions: [sessionRow(1, { cwd: folder })] }))
  const userHome = process.env.HOME
  t.after(() => { process.env.HOME = userHome })
  process.env.HOME = folder

  const engine = await startSpqrEngine({ home, cwd, port: 0, logUnknown: false })
  try {
    const listed = await rpcCall(engine, 'projects.list')
    assert.match(listed.projects[0].unusable, /can not work in your whole home folder/)
    assert.equal(listed.active_id, null)
    assert.equal((await rpcCall(engine, 'projects.set_active', { id: 'p_old' })).active_id, null)
    assert.equal((await rpcCall(engine, 'projects.for_cwd', { cwd: folder })).folder, null)

    const tree = await rpcCall(engine, 'projects.tree')
    assert.equal(tree.active_id, null)
    assert.equal(tree.projects[0].unusable, listed.projects[0].unusable)
    assert.deepEqual(tree.projects[0].sessionIds, ['sess_1'])
    assert.equal((await rpcCall(engine, 'session.create')).info.cwd, cwd)

    process.env.HOME = userHome
    const allowed = await rpcCall(engine, 'projects.list')
    assert.equal(allowed.projects[0].unusable, null)
    assert.equal(allowed.active_id, 'p_old')
    assert.equal((await rpcCall(engine, 'session.create')).info.cwd, folder)
  } finally {
    await engine.close()
  }
})

test("removing a project removes SPQR's private copy of its folder, and never the folder", async () => {
  const home = tmpHome()
  const [folder, chatFolder, gone] = ['spqr-mine-', 'spqr-chat-', 'spqr-gone-'].map(name =>
    fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)))
  )
  const kept = async count => {
    const names = () => fs.readdirSync(path.join(home, 'history')).length
    for (let i = 0; i < 100 && names() !== count; i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(names(), count)
  }
  fs.writeFileSync(path.join(folder, 'mine.txt'), 'mine')
  setHistoryHome(home)
  for (const dir of [folder, chatFolder, gone]) await prepareUndo(dir)
  await kept(3)

  const project = { id: 'p_1', name: 'Mine', primary_path: folder, folders: [{ path: folder, is_primary: true }] }
  fs.writeFileSync(path.join(home, 'projects.json'), JSON.stringify({ version: 1, active_id: 'p_1', projects: [project] }))
  fs.writeFileSync(path.join(home, 'sessions.json'), JSON.stringify({ version: 1, sessions: [sessionRow(1, { cwd: chatFolder })] }))

  const engine = await startSpqrEngine({ home, port: 0, logUnknown: false })
  try {
    await kept(2)
    await rpcCall(engine, 'projects.delete', { id: 'p_1' })
    await kept(1)
    assert.equal(fs.readFileSync(path.join(folder, 'mine.txt'), 'utf8'), 'mine')
  } finally {
    await engine.close()
  }
})

test('the undo copy of a moved project folder survives the start and goes along, and deleting the old project spares it', async () => {
  const home = tmpHome()
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-move-')))
  const [old, moved] = ['old', 'new'].map(name => path.join(root, name))
  const owners = () =>
    fs.readdirSync(path.join(home, 'history')).map(name => JSON.parse(fs.readFileSync(path.join(home, 'history', name, 'spqr.json'), 'utf8')).folder)

  fs.mkdirSync(old)
  setHistoryHome(home)
  await prepareUndo(old)
  fs.renameSync(old, moved)

  const project = { id: 'p_1', name: 'Mine', primary_path: old, folders: [{ path: old, is_primary: true }] }
  fs.writeFileSync(path.join(home, 'projects.json'), JSON.stringify({ version: 1, active_id: 'p_1', projects: [project] }))

  const engine = await startSpqrEngine({ home, port: 0, logUnknown: false })
  try {
    assert.deepEqual(owners(), [old])
    await prepareUndo(moved)
    assert.deepEqual(owners(), [moved])
    await rpcCall(engine, 'projects.delete', { id: 'p_1' })
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.deepEqual(owners(), [moved])
  } finally {
    await engine.close()
  }
})
