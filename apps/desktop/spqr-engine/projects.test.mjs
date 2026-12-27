// Projects and settings survive restart.  Run: node --test spqr-engine/projects.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { WebSocket } from 'ws'

import { startSpqrEngine } from './server.mjs'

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
    assert.deepEqual(listed.projects[0].folders, [])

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
