/**
 * Exercise the real Electron renderer and SPQR Forum in an isolated profile.
 * Defaults to loopback session-backend and SPQR Bridge fixtures. SPQR_FORUM_LIVE=1 opts into one
 * real read-only Bridge task after explicit room-team assignment. Run from the repo root after
 * `npm run build --workspace apps/desktop`.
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
const visualOutput = path.resolve(desktop, '../../output/playwright')
const require = createRequire(path.join(desktop, 'package.json'))
const liveBridge = process.env.SPQR_FORUM_LIVE === '1'
const spqrProduct = process.env.SPQR_DESKTOP === '1'
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-forum-electron-'))
const home = path.join(sandbox, 'home')
const userData = path.join(sandbox, 'user-data')
const spqrHome = path.join(sandbox, 'spqr-runtime')
const bridgeConfig = liveBridge ? path.join(os.homedir(), '.config', 'spqr') : path.join(sandbox, 'bridge-config')
const bridgeRepo = liveBridge ? (process.env.SPQR_REPO || path.join(os.homedir(), 'Projects', 'SPQR', 'bridge')) : path.join(sandbox, 'bridge-repo')
const bridgeLog = path.join(sandbox, 'bridge-calls.jsonl')
const taskWorkspace = liveBridge
  ? path.join(os.homedir(), 'Projects', 'SPQR', 'workspaces', `.forum-live-${process.pid}-${Date.now()}`)
  : path.join(sandbox, 'workspaces', 'forum-task')
fs.mkdirSync(path.join(home, '.hermes'), { recursive: true })
fs.mkdirSync(visualOutput, { recursive: true })
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(bridgeConfig, { recursive: true })
if (!liveBridge) {
  fs.mkdirSync(taskWorkspace, { recursive: true })
  fs.mkdirSync(path.join(sandbox, 'workspaces'), { recursive: true })
}
const faults = []
const config = { model: { default: 'fixture', provider: 'fixture' }, display: {}, agent: {} }

function rpcResult(method) {
  if (method === 'model.options') {return { providers: [], provider: 'fixture', model: 'fixture' }}
  if (method === 'session.active_list') {return { sessions: [] }}
  if (method === 'pet.info') {return { enabled: false }}
  if (method === 'onboarding.state') {return { run: false, eligible: false }}
  if (method === 'shared_metrics.status') {return { enabled: false, send: false, decided: true }}
  if (method === 'commands.catalog') {return { commands: [] }}
  if (method === 'setup.status') {return { provider_configured: true, ready: true, other_providers: true }}
  if (method === 'setup.runtime_check') {return { ok: true, provider: 'fixture', model: 'fixture' }}
  if (method === 'free_tier.status') {return { status: 'not_applicable', free_tier: false }}
  if (method === 'config.get') {return { config }}
  if (method === 'session.list') {return { sessions: [], total: 0, offset: 0, limit: 50 }}

  return {}
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost')
  const routes = {
    '/api/health': { ok: true, status: 'ok' },
    '/api/auth/ws-ticket': { ticket: 'fixture-ticket' },
    '/api/status': { version: 'forum-integration-fixture', config_version: 1, latest_config_version: 1,
      gateway_running: true, gateway_platforms: {}, active_sessions: 0, hermes_home: path.join(home, '.hermes') },
    '/api/config': { config },
    '/api/config/defaults': { config },
    '/api/profiles': { profiles: [{ name: 'default', is_active: true, is_default: true }] },
    '/api/profiles/active': { name: 'default', is_active: true, is_default: true },
    '/api/profiles/sessions': { sessions: [], total: 0, limit: 50, offset: 0 },
    '/api/profiles/sessions/sidebar': { sessions: [], total: 0, limit: 50, offset: 0 },
    '/api/sessions': { sessions: [], total: 0, limit: 50, offset: 0 },
    '/api/model': { provider: 'fixture', model: 'fixture' },
    '/api/models': { models: [], providers: [] },
    '/api/projects': { projects: [] },
    '/api/skills': { skills: [] },
    '/api/tools/terminal/backends': { backends: [] }
  }

  request.resume()
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify(routes[url.pathname] ?? {}))
})

const sockets = new WebSocketServer({ server })
sockets.on('connection', socket => socket.on('message', raw => {
  const frame = JSON.parse(raw.toString())

  if (frame.id !== undefined) {
    socket.send(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: rpcResult(frame.method) }))
  }
}))

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const url = `http://127.0.0.1:${server.address().port}`
fs.writeFileSync(path.join(userData, 'connection.json'), JSON.stringify({ mode: 'remote', remote: { url, authMode: 'oauth' }, profiles: {} }))
fs.writeFileSync(path.join(userData, 'window-state.json'), JSON.stringify({ width: 1440, height: 950, isMaximized: false }))
fs.writeFileSync(path.join(userData, 'zoom-state.json'), JSON.stringify({ zoomLevel: 0 }))

const env = Object.fromEntries(['PATH', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'LANG', 'LC_ALL']
  .filter(key => process.env[key]).map(key => [key, process.env[key]]))
Object.assign(env, {
  HOME: home,
  HERMES_HOME: path.join(home, '.hermes'),
  HERMES_DESKTOP_USER_DATA_DIR: userData,
  HERMES_DESKTOP_APP_NAME: `SPQR-forum-test-${process.pid}`,
  HERMES_DESKTOP_IGNORE_EXISTING: '1',
  HERMES_DESKTOP_ISOLATED_BACKEND: '1',
  HERMES_DESKTOP_SKIP_QUIT_CONFIRM: '1',
  HERMES_DESKTOP_SKIP_PROTOCOL_REGISTRATION: '1',
  SPQR_CONFIG_DIR: bridgeConfig,
  SPQR_REPO: bridgeRepo,
  SPQR_FIXTURE_LOG: bridgeLog,
  ...(spqrProduct ? { SPQR_DESKTOP: '1', SPQR_HOME: spqrHome } : {})
})

let app
let page

try {
  app = await _electron.launch({
    executablePath: require('electron'),
    args: [desktop, '--ozone-platform=wayland', '--disable-gpu', '--no-sandbox'],
    cwd: desktop,
    env
  })
  page = await app.firstWindow()
  if (spqrProduct) {
    assert.equal(await app.evaluate(({ app }) => app.getName()), 'SPQR')
  }
  page.on('pageerror', error => faults.push(error.stack || error.message))
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.show(); window.focus() })

  const setup = page.getByRole('button', { name: 'Skip for now' })
  await setup.waitFor({ timeout: 60000 })
  await setup.click()
  if (spqrProduct) {
    await page.getByRole('button', { name: 'Atrium', exact: true }).click()
  }
  await page.getByRole('heading', { name: 'Atrium', exact: true }).waitFor({ timeout: 30000 })
  if (spqrProduct) {
    const desktopLog = path.join(spqrHome, 'logs', 'desktop.log')
    await expect.poll(() => fs.existsSync(desktopLog) ? fs.readFileSync(desktopLog, 'utf8') : '', { timeout: 15000 })
      .toContain('SPQR engine is ready')
    assert.match(fs.readFileSync(desktopLog, 'utf8'), /app-owned engine listening on loopback/)
  }
  const colosseum = page.locator('[data-floating-pane="spqr:forum"]')
  await expect(colosseum).toBeVisible()
  const gameMenu = page.getByRole('navigation', { name: 'Colosseum menu' })
  await expect(gameMenu).toBeVisible()
  await expect(colosseum.getByRole('application', { name: 'Playable navigation preview of the Colosseum level' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Room task dock' })).toBeVisible()
  if (spqrProduct) {
    await page.screenshot({ path: path.join(visualOutput, 'spqr-outermost-library-feynman.png') })
  }

  const status = colosseum.locator('.spqr-game-level-status')
  if (!liveBridge) {
    await page.getByRole('button', { name: 'Pulvinar', exact: true }).click()
    await expect(status).toContainText('LOCAL PREVIEW · Pulvinar', { timeout: 15000 })
    await expect(page.getByRole('button', { name: 'Occupied Pulvinar' })).toBeDisabled()

    await page.getByRole('button', { name: 'Harena', exact: true }).click()
    await expect(status).toContainText('LOCAL PREVIEW · Harena', { timeout: 15000 })
    await page.getByRole('button', { name: 'Seal Pulvinar' }).click()
    await expect(page.getByRole('button', { name: 'Unseal Pulvinar' })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Pulvinar', exact: true }).click()
    await expect(status).toContainText(/No open route to that location/)
    await page.getByRole('button', { name: 'Unseal Pulvinar' }).click()

    // The game stage intentionally layers over this native summary in the
    // fixed viewport. Trigger the summary's native click without pointer
    // hit-testing through the canvas layer.
    await colosseum.getByText('Edit Colosseum layout', { exact: true }).evaluate(element => element.click())
    await colosseum.getByRole('button', { name: 'Add prop' }).evaluate(element => element.click())
    await expect(colosseum.getByText(/Added a prop\.|There is no free room tile/)).toBeVisible()
    await expect.poll(() => page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('spqr.station.forum.v3') ?? 'null')

      return saved?.present?.props?.some(prop => prop.id === 'forum-prop-1') ?? false
    })).toBe(true)
    await colosseum.getByRole('button', { name: 'Increase prop width' }).evaluate(element => element.click())
    await colosseum.getByRole('button', { name: 'Undo' }).evaluate(element => element.click())
    await colosseum.getByRole('button', { name: 'Redo' }).evaluate(element => element.click())

    await colosseum.getByRole('button', { name: 'Add room', exact: true }).evaluate(element => element.click())
    const addedRoom = await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('spqr.station.forum.v3') ?? 'null')
      const station = saved?.present
      const id = station?.order?.at(-1)

      return id ? { id, name: station.rooms[id]?.name } : null
    })
    assert.ok(addedRoom?.name)
    await expect(gameMenu.getByRole('button', { name: addedRoom.name, exact: true })).toBeVisible()
    await gameMenu.getByRole('button', { name: addedRoom.name, exact: true }).click()
    await expect(status).toContainText(`LOCAL PREVIEW · ${addedRoom.name}`, { timeout: 15000 })
    await page.getByRole('button', { name: 'Harena', exact: true }).click()
    await expect(status).toContainText('LOCAL PREVIEW · Harena', { timeout: 15000 })
    await page.getByRole('button', { name: `Seal ${addedRoom.name}`, exact: true }).click()
    await expect(page.getByRole('button', { name: `Unseal ${addedRoom.name}`, exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: `Unseal ${addedRoom.name}`, exact: true }).click()

    const persistedBeforeReload = await page.evaluate(() => ({
      station: localStorage.getItem('spqr.station.forum.v3'),
      game: localStorage.getItem('spqr.game.forum-v2'),
      seals: localStorage.getItem('spqr.game.forum-seals-v1')
    }))
    assert.ok(persistedBeforeReload.station)
    assert.ok(persistedBeforeReload.game)
    assert.ok(persistedBeforeReload.seals)

    await page.reload()
    await page.getByRole('heading', { name: 'Atrium', exact: true }).waitFor({ timeout: 30000 })
    await expect(status).toContainText('LOCAL PREVIEW · Harena')
    await expect.poll(() => page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('spqr.station.forum.v3') ?? 'null')

      return saved?.present?.props?.find(prop => prop.id === 'forum-prop-1')?.width ?? null
    })).toBe(2)
    await expect(gameMenu.getByRole('button', { name: addedRoom.name, exact: true })).toBeVisible()
    assert.deepEqual(faults, [])
  }

  if (!liveBridge) {
    fs.mkdirSync(path.join(bridgeRepo, 'scripts'), { recursive: true })
    fs.writeFileSync(path.join(bridgeConfig, 'fixture.token'), 'fixture-only\n', { mode: 0o600 })
    fs.writeFileSync(path.join(bridgeConfig, 'bridge.sock'), '')
  }
  const fakeBridgeScript = String.raw`#!/usr/bin/env node
const fs = require('node:fs')
let buffer = ''
let fixtureCancelled = false
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
const toolResult = value => ({ structuredContent: value, content: [{ type: 'text', text: JSON.stringify(value) }] })
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  buffer += chunk
  let end = buffer.indexOf('\n')
  while (end >= 0) {
    const line = buffer.slice(0, end).trim()
    buffer = buffer.slice(end + 1)
    end = buffer.indexOf('\n')
    if (!line) continue
    const message = JSON.parse(line)
    if (message.id === undefined) continue
    if (message.method === 'initialize') {
      reply(message.id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'spqr-fixture', version: '1' } })
      continue
    }
    if (message.method !== 'tools/call') {
      reply(message.id, {})
      continue
    }
    const { name, arguments: args = {} } = message.params
    fs.appendFileSync(process.env.SPQR_FIXTURE_LOG, JSON.stringify({ name, args }) + '\n')
    if (name === 'list_agents') {
      reply(message.id, toolResult({ agents: [{ id: 'codex', adapter: 'fixture', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: 'Isolated fixture agent', limitations: [] }], max_timeout_seconds: 60 }))
    } else if (name === 'start_task') {
      const cancellable = args.task === 'Cancel the stalled task safely.'
      reply(message.id, toolResult({ task_id: cancellable ? 'fixture-task-cancellable' : 'fixture-task-1', agent_id: 'codex', state: cancellable ? 'running' : 'queued', terminal: false }))
    } else if (name === 'get_task') {
      const cancelled = args.task_id === 'fixture-task-cancellable' && fixtureCancelled
      const running = args.task_id === 'fixture-task-cancellable' && !fixtureCancelled
      reply(message.id, toolResult({ task_id: args.task_id, agent_id: 'codex', state: cancelled ? 'cancelled' : running ? 'running' : 'succeeded', terminal: !running, result_text: running ? null : cancelled ? null : 'Fixture room task completed.' }))
    } else if (name === 'cancel_task') {
      fixtureCancelled = true
      reply(message.id, toolResult({ task_id: args.task_id, agent_id: 'codex', state: 'cancelled', terminal: true }))
    } else {
      reply(message.id, toolResult({}))
    }
  }
})
`
  if (!liveBridge) {
    fs.mkdirSync(path.join(bridgeRepo, 'scripts'), { recursive: true })
    fs.writeFileSync(path.join(bridgeConfig, 'fixture.token'), 'fixture-only\n', { mode: 0o600 })
    fs.writeFileSync(path.join(bridgeConfig, 'bridge.sock'), '')
    const fakeBridgePath = path.join(bridgeRepo, 'scripts', 'spqr-v2')
    fs.writeFileSync(fakeBridgePath, fakeBridgeScript, { mode: 0o700 })
    fs.chmodSync(fakeBridgePath, 0o700)
  }

  const taskDock = page.getByRole('region', { name: 'Room task dock' })

  await taskDock.getByRole('button', { name: 'Refresh', exact: true }).click()
  const runLiveTask = async () => {
    const from = process.env.SPQR_TEST_SLOT || 'caesar'
    const agent = process.env.SPQR_TEST_AGENT || 'codex'
    const prompt = `Reply with exactly forum-pong-${Date.now()} and nothing else. Do not read or change files.`
    const roomName = (await taskDock.locator('header strong').textContent())?.trim() || 'Forum'
    fs.mkdirSync(taskWorkspace, { recursive: false })
    await taskDock.getByRole('combobox', { name: 'Slot' }).selectOption(from)
    await taskDock.getByRole('textbox', { name: 'Task for this room' }).fill(prompt)
    await taskDock.getByRole('textbox', { name: 'Workspace directory' }).fill(taskWorkspace)
    await expect(taskDock.getByRole('button', { name: 'Send read-only task' })).toBeDisabled()
    await taskDock.getByRole('checkbox', { name: `Add to ${roomName} team: ${from} · ${agent}`, exact: true }).check()
    await taskDock.getByRole('option', { name: `${from} · ${agent}`, exact: true }).waitFor({ state: 'attached' })
    await expect(taskDock.getByRole('button', { name: 'Send read-only task' })).toBeEnabled()
    await taskDock.getByRole('button', { name: 'Send read-only task' }).click()
    await expect(taskDock.locator('.spqr-room-task-state')).toHaveText(/succeeded|completed|failed|timed_out|cancelled|usage_exhausted/, { timeout: 300000 })
    const state = await taskDock.locator('.spqr-room-task-state').textContent()
    const result = await taskDock.locator('[aria-label="Agent result"]').textContent().catch(() => '')
    assert.ok(state === 'succeeded' || state === 'completed', `live task ended ${state}`)
    assert.ok((result || '').includes('forum-pong-'), `unexpected live result: ${JSON.stringify(result)}`)
    assert.deepEqual(faults, [])
    console.log(`LIVE PASS: slot/profile=${from}, agent=${agent}, room ${roomName}, read_only, workspace ${taskWorkspace}, result ${JSON.stringify(result)}`)
  }

  if (liveBridge) {
    await runLiveTask()
  } else {
    await page.getByRole('button', { name: 'Pulvinar', exact: true }).click()
    await expect(taskDock.locator('header')).toContainText('Pulvinar')
    await taskDock.getByRole('textbox', { name: 'Task for this room' }).fill('Inspect the Pulvinar route safely.')
    await taskDock.getByRole('textbox', { name: 'Workspace directory' }).fill(taskWorkspace)
    await expect(taskDock.getByRole('button', { name: 'Send read-only task' })).toBeDisabled()
    await taskDock.getByRole('checkbox', { name: 'Add to Pulvinar team: fixture · codex', exact: true }).check()
    await expect(taskDock.getByText('SPQR slot · fixture', { exact: true })).toBeVisible()
    await taskDock.getByRole('option', { name: 'codex · Isolated fixture agent', exact: true }).waitFor({ state: 'attached' })
    await expect(taskDock.getByRole('button', { name: 'Send read-only task' })).toBeEnabled()
    await expect(status).toContainText('codex · Pulvinar', { timeout: 15000 })
    await taskDock.getByRole('button', { name: 'Send read-only task' }).click()
    await expect(taskDock.locator('[aria-label="Agent result"]')).toContainText('Fixture room task completed.', { timeout: 15000 })

    const bridgeCalls = fs.readFileSync(bridgeLog, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    const startedTask = bridgeCalls.find(call => call.name === 'start_task')

    assert.ok(startedTask)
    assert.equal(startedTask.args.agent_id, 'codex')
    assert.equal(startedTask.args.access, 'read_only')
    assert.equal(startedTask.args.task, 'Inspect the Pulvinar route safely.')
    assert.match(startedTask.args.context, /location: Pulvinar/)
    assert.equal(startedTask.args.workspace, taskWorkspace)
    await page.reload()
    await page.getByRole('heading', { name: 'Atrium', exact: true }).waitFor({ timeout: 30000 })
    await expect(colosseum).toBeVisible()
    await expect(taskDock.getByRole('button', { name: /Inspect the Pulvinar route safely/ })).toBeVisible()
    await taskDock.getByRole('button', { name: /Inspect the Pulvinar route safely/ }).click()
    await expect(taskDock.locator('[aria-label="Agent result"]')).toContainText('Fixture room task completed.')
    await expect(status).toContainText('codex · Ambulacrum', { timeout: 15000 })
    await page.getByRole('button', { name: 'Pulvinar', exact: true }).click()
    await expect(status).toContainText('codex · Pulvinar', { timeout: 15000 })
    await expect(taskDock.getByRole('checkbox', { name: 'Remove from Pulvinar team: fixture · codex', exact: true })).toBeChecked()
    await taskDock.getByRole('textbox', { name: 'Task for this room' }).fill('Cancel the stalled task safely.')
    await taskDock.getByRole('button', { name: 'Send read-only task' }).click()
    await expect(taskDock.getByRole('button', { name: 'Cancel task' })).toBeVisible()
    await taskDock.getByRole('button', { name: 'Cancel task' }).click()
    await expect(taskDock.locator('.spqr-room-task-state')).toHaveText('cancelled')
    assert.deepEqual(faults, [])

    console.log('PASS: Home route, Forum navigation, occupied-room seal guard, room sealing/path rejection, persistent room add/navigation/sealing, prop edit/undo/redo, reload recovery, read-only Bridge dispatch/result/cancellation through a fake MCP agent, and no renderer errors.')
  }
  console.log(`SANDBOX: ${sandbox}`)
} catch (error) {
  if (page) {await page.screenshot({ path: path.join(here, 'forum-electron-failure.png') }).catch(() => {})}
  throw error
} finally {
  if (liveBridge) {fs.rmSync(taskWorkspace, { recursive: true, force: true })}
  await app?.close().catch(() => {})
  for (const socket of sockets.clients) {socket.terminate()}
  sockets.close()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
}
