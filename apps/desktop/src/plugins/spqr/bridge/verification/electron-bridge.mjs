/** Bridge page, real Electron, live spqr-bridge daemon. Run from the repository root after the
 * renderer build and native bundle. The session backend is the same loopback test double as the
 * shared-memory harness; the SPQR bridge is NOT a double: it uses ~/.config/spqr and the running
 * daemon, and delegates one tiny read-only task (SPQR_TEST_SLOT -> SPQR_TEST_AGENT, default caesar -> claude) to prove the round trip.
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
const desktop = path.resolve(here, '../../../../..')
const require = createRequire(path.join(desktop, 'package.json'))
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-electron-bridge-'))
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
  HERMES_DESKTOP_APP_NAME: `SPQR-bridge-test-${process.pid}`, HERMES_DESKTOP_IGNORE_EXISTING: '1',
  HERMES_DESKTOP_ISOLATED_BACKEND: '1', HERMES_DESKTOP_SKIP_QUIT_CONFIRM: '1',
  HERMES_DESKTOP_SKIP_PROTOCOL_REGISTRATION: '1',
  // The real bridge: the sandboxed HOME must not hide jimmy's slots or the daemon socket.
  SPQR_CONFIG_DIR: path.join(os.homedir(), '.config', 'spqr'),
  SPQR_REPO: process.env.SPQR_REPO || path.join(os.homedir(), 'Projects', 'SPQR', 'bridge')
})
const FROM = process.env.SPQR_TEST_SLOT || 'caesar'
// The bridge caps rounds and stops repeats per principal + agent + workspace each hour, so every
// run uses its own empty workspace under the configured worker root and removes it afterwards.
const checkWorkspaceRoot = process.env.SPQR_TEST_WORKSPACE_ROOT || path.join(path.dirname(env.SPQR_REPO), 'workspaces')
const madeWorkspaceRoot = !fs.existsSync(checkWorkspaceRoot)
fs.mkdirSync(checkWorkspaceRoot, { recursive: true })
const checkWorkspace = path.join(checkWorkspaceRoot, `.bridge-check-${process.pid}-${Date.now()}`)
fs.mkdirSync(checkWorkspace)
const TO = process.env.SPQR_TEST_AGENT || 'omp'
let app
let page
try {
  app = await _electron.launch({ executablePath: require('electron'), args: [desktop, '--ozone-platform=wayland', '--disable-gpu', '--no-sandbox'], cwd: desktop, env })
  page = await app.firstWindow()
  page.on('pageerror', error => faults.push(error.stack || error.message))
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.show(); window.focus() })
  await page.waitForFunction(() => Boolean(globalThis.window.hermesDesktop?.spqrBridge), { timeout: 30000 })
  const status = await page.evaluate(() => globalThis.window.hermesDesktop.spqrBridge.status())
  assert.equal(status.daemonRunning, true, 'spqr-bridge daemon must be running')
  assert.equal(status.scriptFound, true)
  assert.ok(status.slots.includes(FROM))
  checks.push(`Real preload reaches native bridge IPC; slots: ${status.slots.join(', ')}`)

  await page.getByText('Bridge', { exact: true }).first().click()
  await page.getByRole('heading', { name: 'Bridge', exact: true }).waitFor({ timeout: 30000 })
  const throne = page.locator('.throne')
  await throne.locator('.throne-controls select').nth(1).selectOption(FROM)
  const member = throne.locator(`[data-throne-square="${TO}"]`)
  await expect(member).toBeVisible({ timeout: 30000 })
  assert.equal(await page.locator('.bridge-error').count(), 0, 'the Brain connects through the daemon')
  checks.push(`Sidebar opens /bridge; Brain ${FROM} lists its Body over a live spqr-v2 connection`)
  await member.getByRole('button', { name: 'Give task', exact: true }).click()
  await page.screenshot({ path: path.join(here, 'bridge-electron.png') })
  const form = page.getByRole('region', { name: 'Task', exact: true })
  await form.getByLabel('Workspace (absolute path)').fill(checkWorkspace)
  await form.getByPlaceholder('Bounded instructions for the agent').fill(`Reply with exactly pong-${Date.now()} and nothing else. Do not read or change any files.`)
  await form.getByRole('button', { name: 'Start task', exact: true }).click()
  const jobs = page.getByRole('region', { name: 'Jobs', exact: true })
  await expect(jobs.locator('.bridge-route').first()).toHaveText(`${FROM} → ${TO}`, { timeout: 30000 })
  checks.push(`Delegated ${FROM} -> ${TO} read-only through the UI; job listed`)
  await expect(jobs.locator('.bridge-state').first()).toHaveText(/succeeded|failed|timed_out|cancelled|usage_exhausted/, { timeout: 300000 })
  const final = await jobs.locator('.bridge-state').first().textContent()
  await jobs.locator('.bridge-job').first().click()
  const detail = page.getByRole('region', { name: 'Result', exact: true })
  await expect(detail).toBeVisible()
  const text = await detail.locator('pre').first().textContent()
  checks.push(`Job reached ${final}; detail shows: ${JSON.stringify((text || '').slice(0, 120))}`)
  await page.screenshot({ path: path.join(here, `bridge-electron-${FROM}-${TO}.png`) })
  assert.equal(final, 'succeeded')
  assert.match(text || '', /pong/i)
  assert.deepEqual(faults, [])
  console.log('PASS', JSON.stringify(checks, null, 2))
} catch (error) {
  console.log('CHECKS', JSON.stringify(checks, null, 2))
  if (page) await page.screenshot({ path: path.join(here, 'bridge-electron-failure.png') }).catch(() => {})
  throw error
} finally {
  fs.writeFileSync(path.join(here, 'bridge-electron-result.json'), JSON.stringify({ sandbox, checks, faults }, null, 2))
  await app?.close().catch(() => {})
  fs.rmSync(checkWorkspace, { recursive: true, force: true })
  if (madeWorkspaceRoot) {try {fs.rmdirSync(checkWorkspaceRoot)} catch {}}
  for (const socket of sockets.clients) socket.terminate()
  sockets.close()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
}
