import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { onTestFinished, test } from 'vitest'

import { BridgeService } from '../src/plugins/spqr/native/bridge-service'

// A stand-in for scripts/spqr-v2: speaks MCP on stdio and records the slot it was started for.
const FAKE_SPQR_V2 = `#!/usr/bin/env node
const slot = process.argv[2]
const tasks = new Map()
let buf = ''
const send = m => process.stdout.write(JSON.stringify(m) + '\\n')
const ok = (id, value) => send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false, structuredContent: value } })
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  buf += chunk
  let i
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1)
    if (!line.trim()) continue
    const m = JSON.parse(line)
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'fake', version: '0' } } })
    if (m.method !== 'tools/call') continue
    const { name, arguments: a } = m.params
    if (name === 'list_agents') ok(m.id, { agents: [{ id: 'claude', adapter: 'claude', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: slot, limitations: [] }], max_timeout_seconds: 60 })
    if (name === 'start_task') {
      if (a.grant_id === 'nope') { send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'grant_denied' }], isError: true } }); continue }
      const view = { task_id: 't' + (tasks.size + 1), agent_id: a.agent_id, state: 'running', terminal: false, idem: a.idempotency_key, slot }
      tasks.set(view.task_id, view); ok(m.id, view)
    }
    if (name === 'get_task') { const t = tasks.get(a.task_id); t.state = 'succeeded'; t.terminal = true; t.result_text = 'done by ' + slot; ok(m.id, t) }
    if (name === 'cancel_task') { const t = tasks.get(a.task_id); t.state = 'cancelled'; t.terminal = true; ok(m.id, t) }
  }
})
`

async function fixture({ daemon = true } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'spqr-bridge-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const configDir = path.join(root, 'config')
  const repo = path.join(root, 'repo')
  await mkdir(path.join(repo, 'scripts'), { recursive: true })
  await mkdir(configDir)
  const script = path.join(repo, 'scripts', 'spqr-v2')
  await writeFile(script, FAKE_SPQR_V2)
  await chmod(script, 0o755)

  for (const slot of ['caesar', 'codex', 'Bad Name']) {await writeFile(path.join(configDir, `${slot}.token`), 'secret')}

  if (daemon) {
    const server = createServer()
    await new Promise<void>(resolve => server.listen(path.join(configDir, 'bridge.sock'), resolve))
    onTestFinished(() => new Promise<void>(resolve => server.close(() => resolve())))
  }

  let serviceState = daemon ? 'active' : 'inactive'
  const systemctlCalls: string[][] = []

  const service = new BridgeService({ configDir, repo }, path.join(root, 'state'), undefined, async args => {
    systemctlCalls.push(args)

    if (args[0] === 'show') {return serviceState}

    serviceState = args[0] === 'start' ? 'active' : 'inactive'

    return ''
  })

  onTestFinished(() => service.close())

  return { service, root, systemctlCalls }
}

test('discovers valid slots and reports daemon state', async () => {
  const { service } = await fixture()
  const status = await service.status()
  assert.deepEqual(status.slots, ['caesar', 'codex'])
  assert.equal(status.daemonRunning, true)
  assert.equal(status.scriptFound, true)
})

test('starts and stops the shared bridge through its fixed systemd unit', async () => {
  const { service, systemctlCalls } = await fixture()

  const stopped = await service.setDaemonEnabled(false)
  assert.equal(stopped.daemonRunning, false)
  assert.equal(systemctlCalls[0][0], 'stop')
  assert.equal(systemctlCalls[0][1], 'spqr-bridge.service')

  const started = await service.setDaemonEnabled(true)
  assert.equal(started.daemonRunning, true)
  assert.equal(systemctlCalls[2][0], 'start')
  assert.equal(systemctlCalls[2][1], 'spqr-bridge.service')
})

test('each slot gets its own connection and jobs are remembered', async () => {
  const { service } = await fixture()
  const agents = (await service.agents('codex')) as { agents: { description: string }[] }
  assert.equal(agents.agents[0].description, 'codex')

  const started = (await service.start({ slot: 'caesar', agent_id: 'claude', task: 'look', workspace: '/tmp' })) as {
    task_id: string
    slot: string
    idem: string
  }

  assert.equal(started.slot, 'caesar')
  assert.ok(started.idem, 'an idempotency key is always sent')
  assert.equal(service.jobs()[0].state, 'running')

  const done = (await service.get({ slot: 'caesar', task_id: started.task_id })) as { result_text: string }
  assert.equal(done.result_text, 'done by caesar')
  assert.equal(service.jobs()[0].state, 'succeeded')
  assert.equal(service.jobs()[0].terminal, true)
})

test('bridge errors surface and nothing is remembered', async () => {
  const { service } = await fixture()
  await assert.rejects(
    service.start({ slot: 'caesar', agent_id: 'claude', task: 'x', workspace: '/tmp', grant_id: 'nope' }),
    /grant_denied/
  )
  assert.equal(service.jobs().length, 0)
})

test('rejects unknown slots, relative workspaces and missing daemon', async () => {
  const { service } = await fixture({ daemon: false })
  await assert.rejects(service.agents('../caesar'), /unknown slot/)
  await assert.rejects(service.agents('nobody'), /unknown slot/)
  await assert.rejects(service.start({ slot: 'caesar', agent_id: 'claude', task: 'x', workspace: 'rel' }), /absolute/)
  await assert.rejects(service.agents('caesar'), /bridge_daemon_not_running/)
})

test('jobs file is private to the user', async () => {
  const { service, root } = await fixture()
  await service.start({ slot: 'codex', agent_id: 'claude', task: 'look', workspace: '/tmp' })
  const raw = JSON.parse(await readFile(path.join(root, 'state', 'jobs.json'), 'utf8'))
  assert.equal(raw[0].slot, 'codex')
  assert.ok(!JSON.stringify(raw).includes('secret'), 'token contents never reach the jobs file')
})
