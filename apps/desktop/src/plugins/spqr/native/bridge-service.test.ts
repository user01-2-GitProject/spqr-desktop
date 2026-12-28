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

test('lists slots, treating only a missing config dir as no slots', () => {
  const { configDir, root, service } = sandbox()

  writeFileSync(path.join(configDir, 'codex.token'), '')
  writeFileSync(path.join(configDir, 'caesar.token'), '')
  writeFileSync(path.join(configDir, 'notes.txt'), '')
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
