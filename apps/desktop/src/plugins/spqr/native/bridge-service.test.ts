import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, expect, test, vi } from 'vitest'

import { BridgeService } from './bridge-service'

const roots: string[] = []

function sandbox() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'spqr-bridge-service-'))
  roots.push(root)
  const configDir = path.join(root, 'config')
  const stateDir = path.join(root, 'state')
  const repo = path.join(root, 'bridge')
  mkdirSync(configDir, { recursive: true })
  mkdirSync(stateDir, { recursive: true })

  return {
    root,
    configDir,
    stateDir,
    jobsFile: path.join(stateDir, 'jobs.json'),
    teamsFile: path.join(stateDir, 'forum-room-teams.json'),
    service: new BridgeService({ configDir, repo }, stateDir)
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) {rmSync(root, { recursive: true, force: true })}
})

const storedJob = (taskId: string) => ({
  slot: 'codex',
  task_id: taskId,
  agent_id: 'a',
  task: '',
  workspace: '/w',
  access: 'read_only',
  created_at: 1,
  state: 'running',
  terminal: false
})

test('reads job history, treating only a missing file as empty', () => {
  const { jobsFile, service } = sandbox()

  expect(service.jobs()).toEqual([])
  writeFileSync(jobsFile, '[]')
  expect(service.jobs()).toEqual([])
  writeFileSync(jobsFile, JSON.stringify([storedJob('t1')]))
  expect(service.jobs().map(job => job.task_id)).toEqual(['t1'])
})

test('refuses to turn an unreadable job history into an empty list', () => {
  const { jobsFile, service } = sandbox()

  writeFileSync(jobsFile, '{"truncated":')
  expect(() => service.jobs()).toThrow(/not valid JSON/)

  writeFileSync(jobsFile, '{"not":"a list"}')
  expect(() => service.jobs()).toThrow(/not a list/)

  // A path that exists but cannot be read as a file is a read failure, not "none".
  rmSync(jobsFile)
  mkdirSync(jobsFile)
  expect(() => service.jobs()).toThrow(/could not be read/)
})

test('lists external bridge tasks alongside locally started jobs without trusting task text', async () => {
  const { configDir, jobsFile, root } = sandbox()
  const repo = path.join(root, 'bridge')
  const stateDir = path.join(root, 'state')
  writeFileSync(path.join(configDir, 'codex.token'), '')
  writeFileSync(path.join(configDir, 'bridge.sock'), '')
  writeFileSync(jobsFile, JSON.stringify([storedJob('local')]))
  const callTool = vi.fn(async () => ({ tasks: [
    { task_id: 'external', agent_id: 'a', state: 'running', created_at: 42, started_at: 43, finished_at: null, task: '<img src=x onerror=alert(1)>' },
    { task_id: 'local', agent_id: 'a', state: 'succeeded', created_at: 1, started_at: 2, finished_at: 3 }
  ] }))
  const service = new BridgeService({ configDir, repo }, stateDir, () => ({ callTool, close: vi.fn() }))
  await service.agents('codex')

  expect(await service.listedJobs()).toEqual([
    { slot: 'codex', task_id: 'external', agent_id: 'a', task: '', workspace: '', access: 'unknown', created_at: 42000, state: 'running', terminal: false },
    { ...storedJob('local'), state: 'succeeded', terminal: true }
  ])
  expect(callTool).toHaveBeenCalledWith('list_tasks', { limit: 100 }, undefined)
})

test.each([
  ['fails', async () => {throw new Error('expired credential')}],
  ['answers without a task list', async () => ({ tasks: 'none' })]
])('a slot that %s is logged once, not retried, and does not hide local jobs or other slots', async (_case, broken) => {
  const { configDir, jobsFile, root } = sandbox()
  writeFileSync(path.join(configDir, 'codex.token'), '')
  writeFileSync(path.join(configDir, 'other.token'), '')
  writeFileSync(path.join(configDir, 'bridge.sock'), '')
  writeFileSync(jobsFile, JSON.stringify([storedJob('local')]))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const listed = async () => ({ tasks: [{ task_id: 'external', agent_id: 'a', state: 'running', created_at: 42, finished_at: null }] })
  const service = new BridgeService({ configDir, repo: path.join(root, 'bridge') }, path.join(root, 'state'), spec => ({
    callTool: vi.fn(async (tool: string) => tool === 'list_agents' ? { agents: [] } : spec.args[0] === 'codex' ? broken() : listed()),
    close: vi.fn()
  }))
  await service.agents('codex')
  await service.agents('other')

  expect((await service.listedJobs()).map(job => [job.task_id, job.access])).toEqual([['external', 'unknown'], ['local', 'read_only']])
  expect(warn).toHaveBeenCalledTimes(1)
  expect(warn.mock.calls[0]?.[0]).toContain('codex')
  expect(service.unreadJobSlots()).toEqual(['codex'])
  await service.listedJobs()
  expect(warn).toHaveBeenCalledTimes(1)
  expect(service.unreadJobSlots()).toEqual(['codex'])
  warn.mockRestore()
})

test('a slot that refuses the connection is unread before it ever listed jobs', async () => {
  const { configDir, root } = sandbox()
  writeFileSync(path.join(configDir, 'codex.token'), '')
  writeFileSync(path.join(configDir, 'bridge.sock'), '')
  const service = new BridgeService({ configDir, repo: path.join(root, 'bridge') }, path.join(root, 'state'), () => ({
    callTool: vi.fn(async () => {throw new Error('expired token')}),
    close: vi.fn()
  }))

  await expect(service.agents('codex')).rejects.toThrow('expired token')
  await service.listedJobs()

  expect(service.unreadJobSlots()).toEqual(['codex'])
})

test('a slot stops being unread once its jobs are listed again', async () => {
  const { configDir, root } = sandbox()
  writeFileSync(path.join(configDir, 'codex.token'), '')
  writeFileSync(path.join(configDir, 'bridge.sock'), '')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  let broken = true
  const service = new BridgeService({ configDir, repo: path.join(root, 'bridge') }, path.join(root, 'state'), () => ({
    callTool: vi.fn(async (tool: string) => {
      if (tool === 'list_tasks' && broken) {throw new Error('list_tasks timed out')}

      return tool === 'list_tasks' ? { tasks: [] } : { agents: [] }
    }),
    close: vi.fn()
  }))
  await service.agents('codex')
  await service.listedJobs()
  broken = false
  await service.agents('codex')
  expect(service.unreadJobSlots()).toEqual(['codex'])
  await service.listedJobs()

  expect(service.unreadJobSlots()).toEqual([])
  warn.mockRestore()
})

test('listing jobs starts no launcher for a slot this desktop has not used', async () => {
  const { configDir, root } = sandbox()
  for (const slot of ['codex', 'other', 'third']) {writeFileSync(path.join(configDir, `${slot}.token`), '')}
  writeFileSync(path.join(configDir, 'bridge.sock'), '')
  const makeClient = vi.fn(() => ({ callTool: vi.fn(async () => ({ tasks: [] })), close: vi.fn() }))
  const service = new BridgeService({ configDir, repo: path.join(root, 'bridge') }, path.join(root, 'state'), makeClient)
  await service.agents('codex')

  await service.listedJobs()
  await service.listedJobs()

  expect(makeClient).toHaveBeenCalledTimes(1)
})

test.each([
  'Unknown tool: list_tasks',
  'unknown_tool: unknown bridge tool'
])('older bridge without list_tasks retains local history and is no error: %s', async reason => {
  const { configDir, jobsFile, root } = sandbox()
  const repo = path.join(root, 'bridge')
  const stateDir = path.join(root, 'state')
  writeFileSync(path.join(configDir, 'codex.token'), '')
  writeFileSync(path.join(configDir, 'bridge.sock'), '')
  writeFileSync(jobsFile, JSON.stringify([storedJob('local')]))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const service = new BridgeService({ configDir, repo }, stateDir, () => ({
    callTool: vi.fn(async (tool: string) => {
      if (tool === 'list_tasks') {throw new Error(reason)}

      return { agents: [] }
    }),
    close: vi.fn()
  }))
  await service.agents('codex')

  expect(await service.listedJobs()).toEqual([storedJob('local')])
  expect(service.unreadJobSlots()).toEqual([])
  expect(warn).not.toHaveBeenCalled()
  warn.mockRestore()
})

test('reads forum room teams, treating only a missing file as empty', () => {
  const { teamsFile, service } = sandbox()

  expect(service.forumRoomTeams()).toEqual({})
  writeFileSync(teamsFile, JSON.stringify({ curia: [{ slot: 'codex', agentId: 'a' }] }))
  expect(service.forumRoomTeams().curia).toEqual([{ slot: 'codex', agentId: 'a' }])
})

test('refuses to turn an unreadable room roster into an empty roster', () => {
  const { teamsFile, service } = sandbox()

  writeFileSync(teamsFile, 'not json')
  expect(() => service.forumRoomTeams()).toThrow(/not valid JSON/)

  writeFileSync(teamsFile, '[]')
  expect(() => service.forumRoomTeams()).toThrow(/not an object/)
})

test('lists slots, treating only a missing config dir as no slots', async () => {
  const { configDir, root, service } = sandbox()

  writeFileSync(path.join(configDir, 'codex.token'), '')
  writeFileSync(path.join(configDir, 'caesar.token'), '')
  writeFileSync(path.join(configDir, 'notes.txt'), '')
  expect(service.slots()).toEqual(['caesar', 'codex'])

  writeFileSync(path.join(configDir, 'registry.toml'), '[principals.codex]\nagents = ["claude"]\n')
  expect(service.slots()).toEqual(['codex'])
  expect(await service.status()).toMatchObject({ slots: ['codex'], waitingSlots: ['caesar'] })

  writeFileSync(path.join(configDir, 'registry.toml'), 'not a registry')
  expect(service.slots()).toEqual(['caesar', 'codex'])

  const missing = new BridgeService({ configDir: path.join(root, 'nope'), repo: root }, path.join(root, 'state'))
  expect(missing.slots()).toEqual([])

  // A config path that exists but is not a directory is a read failure.
  const file = path.join(root, 'config-file')
  writeFileSync(file, '')
  const broken = new BridgeService({ configDir: file, repo: root }, path.join(root, 'state'))
  expect(() => broken.slots()).toThrow(/could not be read/)
})

test('writes a Forum topic file into the forum folder atomically', async () => {
  const { root, service } = sandbox()
  mkdirSync(path.join(root, 'workspaces'))

  await expect(service.writeForumTopic({ slug: 'release-plan', markdown: '# Release plan\n' }))
    .resolves.toEqual({ path: path.join(root, 'workspaces', 'forum', 'release-plan.md') })
  expect(readFileSync(path.join(root, 'workspaces', 'forum', 'release-plan.md'), 'utf8')).toBe('# Release plan\n')
  expect(readdirSync(path.join(root, 'workspaces', 'forum'))).toEqual(['release-plan.md'])
  expect((await service.status()).forumWorkspace).toBe(path.join(root, 'workspaces', 'forum'))
})

test('refuses Forum topic names that could leave the forum folder, and oversized topics', async () => {
  const { root, service } = sandbox()
  mkdirSync(path.join(root, 'workspaces'))

  for (const slug of ['../x', 'a/b', 'Release', 'a'.repeat(65), '', '.hidden', 42]) {
    await expect(service.writeForumTopic({ slug, markdown: 'x' })).rejects.toThrow('invalid_slug')
  }

  await expect(service.writeForumTopic({ slug: 'big', markdown: 'x'.repeat(2_000_001) })).rejects.toThrow('too_large')
  expect(existsSync(path.join(root, 'workspaces', 'x'))).toBe(false)
})

test('the topic writer refuses a forum folder that is a symlink', async () => {
  const { root, service } = sandbox()
  mkdirSync(path.join(root, 'workspaces'))
  mkdirSync(path.join(root, 'elsewhere'))
  symlinkSync(path.join(root, 'elsewhere'), path.join(root, 'workspaces', 'forum'))

  await expect(service.writeForumTopic({ slug: 'general', markdown: 'x' })).rejects.toThrow('forum_folder_unsafe')
  expect(readdirSync(path.join(root, 'elsewhere'))).toEqual([])
})

test('a planted temp-file symlink cannot redirect the topic write', async () => {
  const { root, service } = sandbox()
  mkdirSync(path.join(root, 'workspaces', 'forum'), { recursive: true })
  const victim = path.join(root, 'victim.txt')
  writeFileSync(victim, 'keep me')
  symlinkSync(victim, path.join(root, 'workspaces', 'forum', '.general.md.tmp'))

  await service.writeForumTopic({ slug: 'general', markdown: '# General\n' })
  expect(readFileSync(victim, 'utf8')).toBe('keep me')
  expect(readFileSync(path.join(root, 'workspaces', 'forum', 'general.md'), 'utf8')).toBe('# General\n')
})

const NOW = '2026-12-29T16:47:06+00:00'
const OLD_BRIDGE = { code: 2, stdout: '', stderr: "spqr-bridge-slot: error: argument cmd: invalid choice: 'agents' (choose from 'new')" }

/** A bridge folder with three agents, and stand-ins for its switch command and its running service. */
function switches({ running = true, statusOf = (id: string): string | undefined => states[id], states = { claude: 'on', agy: 'not_set_up', hermes: 'off' } as Record<string, string> } = {}) {
  const { configDir, root, stateDir } = sandbox()
  const repo = path.join(root, 'bridge')
  const program = path.join(root, 'claude')
  mkdirSync(path.join(repo, '.venv', 'bin'), { recursive: true })
  mkdirSync(path.join(repo, 'config'))
  writeFileSync(path.join(repo, '.venv', 'bin', 'python'), '')
  writeFileSync(program, '', { mode: 0o755 })
  writeFileSync(path.join(repo, 'config', 'bridge.local.toml'), [
    `[agents.claude]\nadapter = "claude"\nbinary = "${program}"`,
    '[agents.agy]\nadapter = "command"\nbinary = "/nowhere/agy"',
    `[agents.hermes]\nadapter = "hermes"\nbinary = "${program}"`
  ].join('\n'))
  writeFileSync(path.join(configDir, 'registry.toml'), '[principals.small]\nagents = ["claude"]\n[principals.wide]\nagents = ["claude", "hermes"]\n')
  for (const slot of ['small', 'wide']) {writeFileSync(path.join(configDir, `${slot}.token`), '')}
  if (running) {writeFileSync(path.join(configDir, 'bridge.sock'), '')}
  const asked: string[] = []
  const close = vi.fn()
  const run = vi.fn(async (_command: string, args: string[]) => {
    const agent = args.includes('--agent') ? args[args.indexOf('--agent') + 1]! : null

    if (agent) {states[agent] = args.includes('--on') ? 'on' : 'off'}

    return {
      code: 0,
      stderr: '',
      stdout: JSON.stringify({ ok: true, agents: Object.fromEntries(Object.entries(states).filter(([id]) => !agent || id === agent).map(([id, status]) => [id, { status, changed_at: NOW }])) })
    }
  })
  const service = new BridgeService({ configDir, repo }, stateDir, spec => ({
    callTool: vi.fn(async () => {
      asked.push(spec.args[0]!)

      return { agents: ['claude', 'hermes'].map(id => ({ id, status: statusOf(id) })) }
    }),
    close
  }), async () => 'active', run)

  return { asked, close, configDir, repo, run, service, states, switched: () => run.mock.calls.map(call => call[1]).filter(args => args.includes('--agent')) }
}

test('lists every agent of the bridge with its state, asking as few connections as needed', async () => {
  const { asked, close, configDir, repo, run, service } = switches()

  expect(await service.agentSwitches()).toEqual({
    agents: [
      { id: 'claude', state: 'on', usageKnown: true, programMissing: false, unconfined: false },
      { id: 'agy', state: 'not_set_up', usageKnown: false, programMissing: true, unconfined: false },
      { id: 'hermes', state: 'off', usageKnown: true, programMissing: false, unconfined: true }
    ]
  })
  expect(asked).toEqual(['wide'])
  expect(close).toHaveBeenCalledTimes(1)
  expect(run).toHaveBeenCalledWith(
    path.join(repo, '.venv', 'bin', 'python'),
    ['-m', 'spqr_bridge.slot', 'agents', '--config', path.join(repo, 'config', 'bridge.local.toml'), '--registry', path.join(configDir, 'registry.toml')],
    expect.objectContaining({ cwd: repo })
  )
})

test('only the running bridge knows that an agent is out of usage, and turning it on asks the bridge to clear that', async () => {
  const live: Record<string, string> = { claude: 'out_of_usage', hermes: 'off' }
  const { service, switched } = switches({ statusOf: id => live[id] })

  expect((await service.agentSwitches()).agents[0]).toMatchObject({ id: 'claude', state: 'out_of_usage' })
  live.claude = 'on'
  const after = await service.setAgentSwitch({ agent: 'claude', enabled: true }, vi.fn())

  expect(after.agents[0]).toMatchObject({ id: 'claude', state: 'on' })
  expect(switched()).toEqual([expect.arrayContaining(['--agent', 'claude', '--on'])])
})

test.each([
  ['on without a running service', { status: 'on' }, { state: 'on', usageKnown: false }],
  ['on with unreadable usage', { status: 'on', usage: 'unknown' }, { state: 'on', usageKnown: false }, 'on'],
  ['out of usage', { status: 'out_of_usage' }, { state: 'out_of_usage', usageKnown: true }]
])('never takes the command\'s word for usage it does not know: %s', async (_name, answer, expected, live?: string) => {
  const { run, service } = switches({ running: Boolean(live), statusOf: () => live })
  run.mockResolvedValue({ code: 0, stderr: '', stdout: JSON.stringify({ ok: true, agents: { claude: answer } }) })

  expect((await service.agentSwitches()).agents[0]).toMatchObject(expected)
})

test('an agent that can not be confined is turned on only after the user confirms, and off without asking', async () => {
  const { service, states, switched } = switches()
  const confirm = vi.fn(async () => false)

  await service.setAgentSwitch({ agent: 'hermes', enabled: true }, confirm)
  expect(confirm).toHaveBeenCalledWith('hermes')
  expect(switched()).toEqual([])

  confirm.mockResolvedValue(true)
  await service.setAgentSwitch({ agent: 'hermes', enabled: true }, confirm)
  expect(states.hermes).toBe('on')

  await service.setAgentSwitch({ agent: 'hermes', enabled: false }, confirm)
  await service.setAgentSwitch({ agent: 'claude', enabled: true }, confirm)
  expect(states.hermes).toBe('off')
  expect(confirm).toHaveBeenCalledTimes(2)
})

test('an agent whose kind can not be read from the configuration counts as one that can not be confined', async () => {
  const { repo, service, switched } = switches()
  writeFileSync(path.join(repo, 'config', 'bridge.local.toml'), "[agents.'claude']\nadapter = 'hermes'\n")
  const confirm = vi.fn(async () => false)

  await service.setAgentSwitch({ agent: 'claude', enabled: true }, confirm)

  expect(confirm).toHaveBeenCalledWith('claude')
  expect(switched()).toEqual([])
})

test('a refusal of the bridge reaches the user in the words of the bridge', async () => {
  const { run, service } = switches()
  const answer = run.getMockImplementation()!
  run.mockImplementation(async (command, args) => args.includes('--on')
    ? { code: 2, stderr: '', stdout: JSON.stringify({ ok: false, error: { code: 'agent_switch_failed', message: "cannot enable 'claude': configured executable for 'claude' not found" } }) }
    : answer(command, args))

  await expect(service.setAgentSwitch({ agent: 'claude', enabled: true }, vi.fn())).rejects.toThrow("cannot enable 'claude': configured executable for 'claude' not found")
})

test.each([
  [{ agent: '--config', enabled: true }],
  [{ agent: 'nobody', enabled: true }],
  [{ agent: 'claude', enabled: 'yes' }],
  [undefined]
])('refuses to switch %j', async input => {
  const { service, switched } = switches()

  await expect(service.setAgentSwitch(input, vi.fn(async () => true))).rejects.toThrow(/unknown agent|enabled must be/)
  expect(switched()).toEqual([])
})

test('a bridge without switches, a damaged switch file and a missing bridge give a sentence and nothing to switch', async () => {
  const { repo, run, service } = switches()

  run.mockResolvedValue(OLD_BRIDGE)
  expect(await service.agentSwitches()).toEqual({ agents: [], problem: expect.stringContaining('older version') })
  await expect(service.setAgentSwitch({ agent: 'claude', enabled: true }, vi.fn())).rejects.toThrow('older version')

  run.mockResolvedValue({ code: 2, stderr: '', stdout: JSON.stringify({ ok: false, error: { code: 'agent_switch_failed', message: 'agent switch file is not valid JSON' } }) })
  expect(await service.agentSwitches()).toEqual({ agents: [], problem: expect.stringMatching(/can not use the file.*not valid JSON.*no new jobs.*can still be read and stopped.*agent-switches\.json/s) })

  run.mockResolvedValue({ code: 1, stdout: '', stderr: 'Traceback\nModuleNotFoundError: pydantic' })
  expect(await service.agentSwitches()).toEqual({ agents: [], problem: expect.stringContaining('ModuleNotFoundError: pydantic') })

  run.mockResolvedValue({ code: 0, stderr: '', stdout: JSON.stringify({ ok: true, agents: { claude: { status: 'maybe' } } }) })
  expect((await service.agentSwitches()).problem).toContain('did not understand')

  rmSync(repo, { recursive: true })
  expect(await service.agentSwitches()).toEqual({ agents: [], problem: expect.stringContaining('not set up on this computer') })
})

test('offers no switches while the running service is an older one that would ignore them', async () => {
  const { service, switched } = switches({ statusOf: () => undefined })

  expect(await service.agentSwitches()).toEqual({ agents: [], problem: expect.stringContaining('old version is still running') })
  await expect(service.setAgentSwitch({ agent: 'claude', enabled: false }, vi.fn())).rejects.toThrow('old version is still running')
  expect(switched()).toEqual([])
})

test('a service that does not answer is named, and a stopped one leaves the usage unknown', async () => {
  const broken = switches({ statusOf: () => {throw new Error('expired token')} })
  expect(await broken.service.agentSwitches()).toEqual({ agents: [], problem: expect.stringContaining('expired token') })

  const stopped = switches({ running: false })
  const list = await stopped.service.agentSwitches()
  expect(stopped.asked).toEqual([])
  expect(list.problem).toBeUndefined()
  expect(list.note).toContain('not running')
  expect(list.agents[0]).toMatchObject({ id: 'claude', state: 'on', usageKnown: false })
})
