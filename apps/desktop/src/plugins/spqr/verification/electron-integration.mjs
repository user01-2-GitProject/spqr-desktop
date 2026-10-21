/** Run from the repository root after renderer and native bundles are built.
 * The loopback gateway is a test double; Electron, preload, plugin, and store are real.
 * No installed gateway, model credentials, or user library is used.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { _electron, expect } from '@playwright/test'
import { WebSocketServer } from 'ws'

const here = path.dirname(fileURLToPath(import.meta.url))
const desktop = path.resolve(here, '../../../..')
const require = createRequire(path.join(desktop, 'package.json'))
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-electron-memory-'))
const home = path.join(sandbox, 'home')
const userData = path.join(sandbox, 'user-data')
fs.mkdirSync(path.join(home, '.hermes'), { recursive: true })
fs.mkdirSync(userData, { recursive: true })
const requests = []
const faults = []
const checks = []
const config = { model: { default: 'fixture', provider: 'fixture' }, display: {}, agent: {} }
function result(method) {
  if (method === 'model.options') return { providers: [], provider: 'fixture', model: 'fixture' }
  if (method === 'session.active_list') return { sessions: [] }
  if (method === 'pet.info') return { enabled: false }
  if (method === 'onboarding.state') return { run: false, eligible: false }
  if (method === 'shared_metrics.status') return { enabled: false, send: false, decided: true }
  if (method === 'commands.catalog') return { commands: [] }
  if (method === 'setup.status') return { provider_configured: true, ready: true, other_providers: true }
  if (method === 'setup.runtime_check') return { ok: true, provider: 'fixture', model: 'fixture' }
  if (method === 'free_tier.status') return { status: 'not_applicable', free_tier: false }
  if (method === 'config.get') return { config }
  if (method === 'session.list') return { sessions: [], total: 0, offset: 0, limit: 50 }
  if (method === 'profiles.list') return { profiles: [{ name: 'default', is_active: true, is_default: true }] }
  if (method === 'events.replay') return { events: [] }
  return {}
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  requests.push(`${req.method} ${url.pathname}`)
  res.setHeader('Content-Type', 'application/json')
  const routes = {
    '/api/health': { ok: true, status: 'ok' },
    '/api/auth/ws-ticket': { ticket: 'fixture-ticket' },
    '/api/status': { version: 'integration-fixture', config_version: 1, latest_config_version: 1,
      gateway_running: true, gateway_platforms: {}, active_sessions: 0, hermes_home: path.join(home, '.hermes') },
    '/api/config': { config },
    '/api/config/defaults': { config },
    '/api/profiles': { profiles: [{ name: 'default', is_active: true, is_default: true }] },
    '/api/profiles/sessions': { sessions: [], total: 0, limit: 50, offset: 0 },
    '/api/profiles/sessions/sidebar': { sessions: [], total: 0, limit: 50, offset: 0 },
    '/api/sessions': { sessions: [], total: 0, limit: 50, offset: 0 },
    '/api/model': { provider: 'fixture', model: 'fixture' },
    '/api/models': { models: [], providers: [] },
    '/api/projects': { projects: [] },
    '/api/skills': { skills: [] },
    '/api/tools/terminal/backends': { backends: [] }
  }
  req.resume()
  res.end(JSON.stringify(routes[url.pathname] ?? {}))
})
const sockets = new WebSocketServer({ server })
sockets.on('connection', socket => socket.on('message', raw => {
  const frame = JSON.parse(raw.toString())
  requests.push(`RPC ${frame.method}`)
  if (frame.id !== undefined) socket.send(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: result(frame.method) }))
}))
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const url = `http://127.0.0.1:${server.address().port}`
fs.writeFileSync(path.join(userData, 'connection.json'), JSON.stringify({ mode: 'remote', remote: { url, authMode: 'oauth' }, profiles: {} }))
fs.writeFileSync(path.join(userData, 'window-state.json'), JSON.stringify({ width: 1440, height: 950, isMaximized: false }))
fs.writeFileSync(path.join(userData, 'zoom-state.json'), JSON.stringify({ zoomLevel: 0 }))
const allowed = ['PATH', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'LANG', 'LC_ALL']
const env = Object.fromEntries(allowed.filter(key => process.env[key]).map(key => [key, process.env[key]]))
Object.assign(env, {
  HOME: home, HERMES_HOME: path.join(home, '.hermes'), HERMES_DESKTOP_USER_DATA_DIR: userData,
  HERMES_DESKTOP_APP_NAME: `SPQR-memory-test-${process.pid}`, HERMES_DESKTOP_IGNORE_EXISTING: '1',
  HERMES_DESKTOP_ISOLATED_BACKEND: '1', HERMES_DESKTOP_SKIP_QUIT_CONFIRM: '1',
  HERMES_DESKTOP_SKIP_PROTOCOL_REGISTRATION: '1'
})
let app
let page
try {
  app = await _electron.launch({ executablePath: require('electron'), args: [desktop, '--ozone-platform=wayland', '--disable-gpu', '--no-sandbox'], cwd: desktop, env })
  page = await app.firstWindow()
  page.on('pageerror', error => faults.push(error.stack || error.message))
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.show(); window.focus() })
  await page.waitForFunction(() => Boolean(globalThis.window.hermesDesktop?.sharedMemory), { timeout: 30000 })
  const initial = await page.evaluate(() => globalThis.window.hermesDesktop.sharedMemory.list())
  assert.equal(initial.directory, path.join(userData, 'shared-memory'))
  assert.deepEqual(initial.notes, [])
  checks.push('Real preload invokes registered native IPC; initially empty store is under isolated userData')
  await page.getByText('Shared memory', { exact: true }).click()
  await page.getByRole('heading', { name: 'Shared memory', exact: true }).waitFor({ timeout: 30000 })
  const memory = page.getByRole('region', { name: 'Shared memory', exact: true })
  const apiList = () => page.evaluate(() => globalThis.window.hermesDesktop.sharedMemory.list())
  async function create(title, content) {
    await memory.getByRole('button', { name: 'New note', exact: true }).first().click()
    await memory.getByRole('textbox', { name: 'Note title', exact: true }).fill(title)
    await memory.getByRole('textbox', { name: 'Markdown', exact: true }).fill(content)
    await memory.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(memory.getByRole('button', { name: `Notes: ${title}`, exact: true })).toBeVisible()
  }
  await create('Orion', 'A local team library.\n\n[[Lyra]] [[Vela]]')
  await create('Lyra', 'Linked project details.\n\n[[Orion]]')
  await create('Vela', 'A third note in the shared graph.')
  const library = await apiList()
  assert.equal(library.notes.length, 3)
  for (const note of library.notes) assert.ok(fs.readFileSync(path.join(library.directory, `${note.id}.md`), 'utf8').includes(note.content))
  checks.push('Three notes created through real UI; native Markdown files and IPC rereads agree')
  await memory.getByRole('button', { name: 'Notes: Lyra', exact: true }).click()
  await expect(memory.locator('.memory-relations')).toContainText('Backlinks')
  assert.equal(await memory.locator('.memory-relations').getByRole('button', { name: 'Orion', exact: true }).count(), 2)
  await memory.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(memory.locator('.memory-preview')).toContainText('Linked project details.')
  await memory.getByRole('button', { name: 'Edit', exact: true }).click()
  await memory.getByRole('textbox', { name: 'Search notes', exact: true }).fill('third note')
  await expect(memory.getByRole('button', { name: 'Notes: Vela', exact: true })).toBeVisible()
  assert.equal(await memory.locator('.memory-note-list button').count(), 1)
  await memory.getByRole('textbox', { name: 'Search notes', exact: true }).fill('')
  checks.push('Wikilinks, derived backlinks, Markdown preview, and full-text search verified through UI')
  await memory.getByRole('button', { name: 'Graph', exact: true }).click()
  const graph = memory.locator('[data-part="memory-graph"]')
  const stage = graph.locator('svg > g').first()
  const beforeZoom = await stage.getAttribute('transform')
  await graph.getByRole('button', { name: 'Zoom in', exact: true }).click()
  assert.notEqual(await stage.getAttribute('transform'), beforeZoom)
  const afterZoom = await stage.getAttribute('transform')
  const target = graph.locator('svg g[role="button"][aria-label="Orion"]')
  const nodeBefore = await target.getAttribute('transform')
  const box = await target.locator('circle').boundingBox()
  assert.ok(box)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 - 45, box.y + box.height / 2 + 25, { steps: 8 })
  await page.mouse.up()
  const nodeAfter = await target.getAttribute('transform')
  assert.notEqual(nodeAfter, nodeBefore)
  await memory.getByRole('button', { name: 'Refresh', exact: true }).evaluate(button => {
    globalThis.window.__memoryRefreshFinished = false
    let sawLoading = false
    const observer = new globalThis.MutationObserver(() => {
      if (button.disabled) sawLoading = true
      else if (sawLoading) { globalThis.window.__memoryRefreshFinished = true; observer.disconnect() }
    })
    observer.observe(button, { attributes: true, attributeFilter: ['disabled'] })
  })
  await memory.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.waitForFunction(() => globalThis.window.__memoryRefreshFinished === true)
  await expect(memory.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled()
  assert.equal(await target.getAttribute('transform'), nodeAfter)
  assert.equal(await stage.getAttribute('transform'), afterZoom)
  checks.push('Graph zoom and actual pointer drag work; unchanged native refresh preserves node positions and camera')
  await graph.getByRole('button', { name: 'Reset view', exact: true }).click()
  await page.screenshot({ path: path.join(here, 'shared-memory-electron.png') })
  await memory.getByRole('button', { name: 'Graph', exact: true }).click()
  await memory.locator('.memory-panes').evaluate(element => { element.scrollTop = 0 })
  await memory.locator('.memory-editor').evaluate(element => { element.scrollTop = 0 })
  const markdown = memory.getByRole('textbox', { name: 'Markdown', exact: true })
  const editorBox = await markdown.boundingBox()
  assert.ok(editorBox && editorBox.height >= 170)
  await expect(markdown).toBeInViewport({ ratio: 0.9 })
  await page.screenshot({ path: path.join(here, 'shared-memory-electron-split.png') })
  await graph.locator('svg').scrollIntoViewIfNeeded()
  await expect(graph.locator('svg')).toBeInViewport({ ratio: 0.9 })
  assert.equal(await graph.locator('svg g[role="button"]').count(), 3)
  await page.screenshot({ path: path.join(here, 'shared-memory-electron-split-scrolled.png') })
  checks.push('Narrow split editor has at least 170px visible Markdown area; graph remains reachable by scrolling')
  await memory.getByRole('button', { name: 'Notes: Vela', exact: true }).click()
  await memory.getByRole('button', { name: 'Delete note', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal((await apiList()).notes.length, 3)
  await memory.getByRole('button', { name: 'Delete note', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete note', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  assert.equal((await apiList()).notes.length, 2)
  checks.push('Shared delete confirmation cancel preserves note; confirmed deletion removes native file')
  await page.reload()
  await page.getByRole('heading', { name: 'Shared memory', exact: true }).waitFor({ timeout: 30000 })
  assert.equal((await apiList()).notes.length, 2)
  checks.push('Real renderer reload retains native library; no browser-only storage substituted')
  assert.deepEqual(faults, [])
  console.log('PASS', JSON.stringify(checks, null, 2))
  console.log('REQUESTS', JSON.stringify(requests))
  console.log('FAULTS', JSON.stringify(faults))
} catch (error) {
  if (page) await page.screenshot({ path: path.join(here, 'electron-failure.png') }).catch(() => {})
  throw error
} finally {
  fs.writeFileSync(path.join(here, 'electron-integration-result.json'), JSON.stringify({ sandbox, checks, faults, requests }, null, 2))
  await app?.close().catch(() => {})
  for (const socket of sockets.clients) socket.terminate()
  sockets.close()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
}
