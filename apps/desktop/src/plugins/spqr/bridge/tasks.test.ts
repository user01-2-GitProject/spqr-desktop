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

test('a task started while the list is being re-read stays in the list', async () => {
  const api = fakeApi()
  await loadSpqrTasks(api, 'caesar')
  let finish!: (jobs: StoredJob[]) => void
  vi.mocked(api.jobs).mockImplementationOnce(() => new Promise(resolve => {finish = resolve}))

  const reading = loadSpqrTasks(api, 'caesar', true)
  await startSpqrTask(api, { agent_id: 'puq', task: 'Started meanwhile', workspace: '/r', access: 'read_only' })
  finish([])
  await reading

  expect($spqrTasks.get().jobs.map(job => job.task_id)).toEqual(['new-1'])
})

const outside = (state: string, terminal: boolean): StoredJob => ({ slot: 'caesar', task_id: 'outside', agent_id: 'puq', task: '', workspace: '', access: 'unknown', created_at: 5, state, terminal })

test('a failed listing keeps the known jobs and says so until a listing succeeds', async () => {
  const api = fakeApi([outside('succeeded', true)])
  await loadSpqrTasks(api, 'caesar')
  const local = { ...outside('succeeded', true), task_id: 'local', created_at: 6 }
  vi.mocked(api.jobs).mockResolvedValue([local])
  api.unreadJobSlots = vi.fn(async () => ['caesar'])
  await loadSpqrTasks(api, 'caesar', true)

  expect($spqrTasks.get().jobs.map(job => job.task_id)).toEqual(['local', 'outside'])
  expect($spqrTasks.get().listError).toBe('SPQR could not read the job list from Rubicon. The jobs shown may be out of date.')

  vi.mocked(api.unreadJobSlots).mockResolvedValue([])
  const again = loadSpqrTasks(api, 'caesar', true)
  expect($spqrTasks.get().listError).not.toBe('')
  await again
  expect($spqrTasks.get().listError).toBe('')
  expect($spqrTasks.get().jobs.map(job => job.task_id)).toEqual(['local'])
})

test('another slot that cannot be listed is no error for this one', async () => {
  const api = fakeApi([outside('succeeded', true)])
  api.unreadJobSlots = vi.fn(async () => ['codex'])
  await loadSpqrTasks(api, 'caesar')

  expect($spqrTasks.get().listError).toBe('')
})

test('a rejected listing gives its reason without the technical prefix', async () => {
  const api = fakeApi()
  vi.mocked(api.jobs).mockRejectedValue(new Error("Error invoking remote method 'spqr:bridge:jobs': Error: SPQR job history is not valid JSON"))
  await loadSpqrTasks(api, 'caesar')

  expect($spqrTasks.get().listError).toBe('SPQR could not read the job list. The jobs shown may be out of date. (SPQR job history is not valid JSON)')
})

test('a running job that cannot be checked is an error until a check succeeds, also when another job answers', async () => {
  vi.useFakeTimers()
  const api = fakeApi([outside('running', false), { ...outside('running', false), task_id: 'fine' }])
  vi.mocked(api.get).mockImplementation(async ({ task_id }) => {
    if (task_id === 'outside') {throw new Error('get_task timed out')}

    return { task_id, agent_id: 'puq', state: 'running', terminal: false }
  })
  await loadSpqrTasks(api, 'caesar')
  await vi.advanceTimersByTimeAsync(4000)
  expect($spqrTasks.get().listError).toBe('SPQR could not check a running job. The jobs shown may be out of date. (get_task timed out)')

  vi.mocked(api.get).mockImplementation(async ({ task_id }) => ({ task_id, agent_id: 'puq', state: 'running', terminal: false }))
  await vi.advanceTimersByTimeAsync(4000)
  expect($spqrTasks.get().listError).toBe('')
})
