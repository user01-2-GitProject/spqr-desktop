// @vitest-environment jsdom

import { afterEach, expect, test, vi } from 'vitest'

import { $forumEntities, resetForumEntities, syncForumAgentRoster } from '../game/entities'
import { $spqrTasks, cancelSpqrTask, loadSpqrTasks, spqrTaskKey, startSpqrTask } from './tasks'
import type { BridgeApi, StoredJob } from './types'

afterEach(() => {
  vi.useRealTimers()
  resetForumEntities()
  localStorage.clear()
})

function fakeApi(jobs: StoredJob[] = []): BridgeApi {
  return {
    status: vi.fn(async () => ({ configDir: '/c', repo: '/r', daemonRunning: true, scriptFound: true, slots: ['caesar'] })),
    setDaemonEnabled: vi.fn(),
    agents: vi.fn(async () => ({ agents: [{ id: 'puq', adapter: 'local', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] }], max_timeout_seconds: 60 })),
    forumRoomTeams: vi.fn(async () => ({})),
    setForumRoomTeamMember: vi.fn(async () => ({})),
    start: vi.fn(async input => ({ task_id: 'new-1', agent_id: input.agent_id, state: 'queued', terminal: false })),
    startForumTask: vi.fn(),
    get: vi.fn(async ({ task_id }) => ({ task_id, agent_id: 'puq', state: 'succeeded', terminal: true, result_text: 'SPQR OK 41' })),
    cancel: vi.fn(async ({ task_id }) => ({ task_id, agent_id: 'puq', state: 'cancelled', terminal: true, error: 'Stopped by user.' })),
    jobs: vi.fn(async () => jobs),
    writeForumTopic: vi.fn(async () => ({ path: '/w/forum/t.md' }))
  }
}

test('coalesces consumers into one selected-slot job read and one task poller', async () => {
  vi.useFakeTimers()
  const api = fakeApi([
    { slot: 'caesar', task_id: 'live-1', agent_id: 'puq', task: 'Reply once', workspace: '/r', access: 'read_only', created_at: 2, state: 'running', terminal: false },
    { slot: 'codex', task_id: 'other-1', agent_id: 'puq', task: 'Other identity', workspace: '/r', access: 'read_only', created_at: 1, state: 'running', terminal: false }
  ])

  const [first, second, third] = await Promise.all([
    loadSpqrTasks(api, 'caesar'),
    loadSpqrTasks(api, 'caesar'),
    loadSpqrTasks(api, 'caesar')
  ])

  expect(api.jobs).toHaveBeenCalledTimes(1)
  expect(first.jobs.map(job => job.task_id)).toEqual(['live-1'])
  expect(second).toEqual(first)
  expect(third).toEqual(first)

  await vi.advanceTimersByTimeAsync(4000)

  expect(api.get).toHaveBeenCalledTimes(1)
  expect(api.get).toHaveBeenCalledWith({ slot: 'caesar', task_id: 'live-1' })
  expect($spqrTasks.get().details[spqrTaskKey('caesar', 'live-1')]?.result_text).toBe('SPQR OK 41')
  expect($spqrTasks.get().jobs[0]).toMatchObject({ state: 'succeeded', terminal: true })
})

test('publishes an acknowledged start immediately and marks its Colosseum unit working', async () => {
  const api = fakeApi()
  syncForumAgentRoster([{ slot: 'caesar', agentId: 'puq' }])

  const started = await startSpqrTask(api, {
    agent_id: 'puq',
    task: 'Reply with exactly: SPQR OK 42',
    workspace: '/r',
    access: 'read_only'
  })

  expect(started.job).toMatchObject({ slot: 'caesar', task_id: 'new-1', state: 'queued' })
  expect($spqrTasks.get().jobs[0]?.task).toContain('SPQR OK 42')
  expect($forumEntities.get()[0]).toMatchObject({ taskId: 'new-1', taskState: 'queued' })
})

test('retains a cancelled task error as shared readable detail', async () => {
  const job = { slot: 'caesar', task_id: 'live-2', agent_id: 'puq', task: 'Stop me', workspace: '/r', access: 'read_only', created_at: 3, state: 'running', terminal: false }
  const api = fakeApi([job])
  await loadSpqrTasks(api, 'caesar')

  await cancelSpqrTask(api, job)

  expect($spqrTasks.get().jobs[0]).toMatchObject({ state: 'cancelled', terminal: true })
  expect($spqrTasks.get().details[spqrTaskKey('caesar', 'live-2')]?.error).toBe('Stopped by user.')
})

test('a start that finishes after the slot changed stays out of the new slot\'s list', async () => {
  const api = fakeApi()
  let finish!: (value: Awaited<ReturnType<BridgeApi['start']>>) => void
  vi.mocked(api.start).mockImplementation(() => new Promise(resolve => {finish = resolve}))

  const pending = startSpqrTask(api, { agent_id: 'puq', task: 'Slow start', workspace: '/r', access: 'read_only' })
  await vi.waitFor(() => expect(api.start).toHaveBeenCalled())
  await loadSpqrTasks(api, 'augustus')
  finish({ task_id: 'old-slot-1', agent_id: 'puq', state: 'queued', terminal: false })
  const started = await pending

  expect(started.job).toMatchObject({ slot: 'caesar', task_id: 'old-slot-1' })
  expect($spqrTasks.get().slot).toBe('augustus')
  expect($spqrTasks.get().jobs.some(job => job.task_id === 'old-slot-1')).toBe(false)
})
