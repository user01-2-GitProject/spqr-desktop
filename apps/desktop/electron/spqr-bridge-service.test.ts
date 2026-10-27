import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { onTestFinished, test } from 'vitest'

import { BridgeService } from '../src/plugins/spqr/native/bridge-service'

async function fixture({ daemon = true, makeClient }: {
  daemon?: boolean
  makeClient?: ConstructorParameters<typeof BridgeService>[2]
} = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'spqr-bridge-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const configDir = path.join(root, 'config')
  const repo = path.join(root, 'repo')
  await mkdir(path.join(repo, 'scripts'), { recursive: true })
  await mkdir(configDir)
  await writeFile(path.join(repo, 'scripts', 'spqr-v2'), 'test bridge client target')

  for (const slot of ['caesar', 'codex', 'Bad Name']) {await writeFile(path.join(configDir, `${slot}.token`), 'secret')}

  if (daemon) {
    // BridgeService only checks this socket path before spawning the stdio client.
    // A marker file avoids requiring Unix-domain socket permissions in sandboxed test runners.
    await writeFile(path.join(configDir, 'bridge.sock'), '')
  }

  let serviceState = daemon ? 'active' : 'inactive'
  const systemctlCalls: string[][] = []

  const fakeClient = makeClient ?? (spec => {
    const slot = spec.args[0]
    const tasks = new Map<string, Record<string, unknown>>()

    return {
      callTool: async (name: string, args: Record<string, unknown>) => {
        if (name === 'list_agents') {return { agents: [{ id: 'claude', adapter: 'claude', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: slot, limitations: [] }], max_timeout_seconds: 60 }}
        if (name === 'start_task') {
          if (args.grant_id === 'nope') {throw new Error('grant_denied')}
          const view = { task_id: `t${tasks.size + 1}`, agent_id: args.agent_id, access: args.access, state: 'running', terminal: false, idem: args.idempotency_key, slot }
          tasks.set(view.task_id, view)

          return view
        }
        const task = tasks.get(String(args.task_id))
        if (!task) {throw new Error('task_not_found')}
        if (name === 'get_task') {Object.assign(task, { state: 'succeeded', terminal: true, result_text: `done by ${slot}` })}
        if (name === 'cancel_task') {Object.assign(task, { state: 'cancelled', terminal: true })}

        return task
      },
      close: () => {}
    }
  })
  const service = new BridgeService({ configDir, repo }, path.join(root, 'state'), fakeClient, async args => {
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

test('Forum dispatch requires the exact room and unit membership and enforces read-only access', async () => {
  const { service, root } = await fixture({
    makeClient: () => ({
      callTool: async (name: string, args: Record<string, unknown>) => {
        assert.equal(name, 'start_task')
        return { task_id: 'forum-task', agent_id: args.agent_id, access: args.access, state: 'running', terminal: false }
      },
      close: () => {}
    })
  })
  const teams = await service.setForumRoomTeamMember({
    room_id: 'atrium',
    member: { slot: 'caesar', agentId: 'claude' },
    allowed: true
  })

  assert.deepEqual(teams, { atrium: [{ slot: 'caesar', agentId: 'claude' }] })
  await assert.rejects(service.startForumTask({
    room_id: 'atrium', slot: 'codex', agent_id: 'claude', task: 'deny mismatched slot', workspace: '/tmp'
  }), /forum_room_team_denied/)
  await assert.rejects(service.startForumTask({
    room_id: 'basilica', slot: 'caesar', agent_id: 'claude', task: 'deny mismatched room', workspace: '/tmp'
  }), /forum_room_team_denied/)

  const started = await service.startForumTask({
    room_id: 'atrium', slot: 'caesar', agent_id: 'claude', task: 'review safely', workspace: '/tmp', access: 'write'
  }) as { access: string; task_id: string }

  assert.equal(started.access, 'read_only')
  assert.equal(service.jobs()[0].forum_room_id, 'atrium')
  assert.equal(service.jobs()[0].access, 'read_only')
  assert.equal(JSON.parse(await readFile(path.join(root, 'state', 'forum-room-teams.json'), 'utf8')).atrium[0].agentId, 'claude')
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
