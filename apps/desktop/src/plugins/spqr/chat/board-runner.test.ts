// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { BridgeApi, StartInput } from '../bridge/types'
import { resetForumEntities } from '../game/entities'
import { $forumBoard, FORUM_BOARD_KEY, type ForumBoard, type ForumTopic, loadForumBoard, updateForumBoard } from './board'
import { $runningTopics, postToTopic, resumePendingPosts, type RunnerDeps, stopTopic } from './board-runner'

const AGENTS = ['codex', 'omp', 'puq']

/** Replies are scripted per agent; each start takes the next one. A reply may be held until released. */
function fakeBridge(script: Record<string, string[]>, failures: Record<string, string> = {}) {
  const queues = Object.fromEntries(Object.entries(script).map(([k, v]) => [k, [...v]]))
  const results = new Map<string, { text?: string; error?: string }>()
  const holds = new Map<string, () => void>()
  const held = new Set<string>()
  const started: StartInput[] = []
  let n = 0

  const api = {
    status: vi.fn(async () => ({ configDir: '/c', repo: '/r', daemonRunning: true, scriptFound: true, slots: ['caesar'], defaultWorkspace: '/r/workspaces', forumWorkspace: '/r/workspaces/forum' })),
    setDaemonEnabled: vi.fn(),
    agents: vi.fn(async () => ({ agents: AGENTS.map(id => ({ id, adapter: 'omp', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] })), max_timeout_seconds: 60 })),
    forumRoomTeams: vi.fn(async () => ({})),
    setForumRoomTeamMember: vi.fn(async () => ({})),
    start: vi.fn(async (input: StartInput) => {
      started.push(input)
      const id = `task-${++n}`

      if (failures[input.agent_id]) {results.set(id, { error: failures[input.agent_id] })} else {results.set(id, { text: queues[input.agent_id]?.shift() ?? 'ok' })}

      return { task_id: id, agent_id: input.agent_id, state: 'queued', terminal: false }
    }),
    startForumTask: vi.fn(),
    get: vi.fn(async ({ task_id }: { task_id: string }) => {
      if (held.has(task_id)) {await new Promise<void>(resolve => holds.set(task_id, resolve))}
      const result = results.get(task_id)!

      return result.error
        ? { task_id, agent_id: 'x', state: 'failed', terminal: true, error: result.error }
        : { task_id, agent_id: 'x', state: 'succeeded', terminal: true, result_text: result.text }
    }),
    cancel: vi.fn(),
    jobs: vi.fn(async () => []),
    writeForumTopic: vi.fn(async ({ slug }: { slug: string }) => ({ path: `/r/workspaces/forum/${slug}.md` }))
  } as unknown as BridgeApi

  return { api, started, hold: (taskId: string) => held.add(taskId), release: (taskId: string) => {held.delete(taskId); holds.get(taskId)?.()} }
}

const topic: ForumTopic = { id: 't1', slug: 'release-plan', title: 'Release plan', posts: [], updatedAt: 0 }

beforeEach(() => {
  updateForumBoard((): ForumBoard => ({ topics: [{ ...topic, posts: [] }], readBy: {} }))
})

afterEach(() => {
  resetForumEntities()
  localStorage.clear()
})

const posts = () => $forumBoard.get().topics[0]!.posts
const deps = (api: BridgeApi, extra: Partial<RunnerDeps> = {}): RunnerDeps => ({ api, workspace: '/r/workspaces/forum', available: AGENTS, imperator: null, ...extra })

test('mentioned agents answer one at a time; the later one sees the earlier reply', async () => {
  const bridge = fakeBridge({ codex: ['Rome.'], puq: ['Agreed, Rome.'] })
  await postToTopic(deps(bridge.api), 't1', '@codex @puq capital of Italy?', [])

  expect(bridge.started.map(s => s.agent_id)).toEqual(['codex', 'puq'])
  expect(bridge.started[1]!.context).toContain('codex: Rome.')
  expect(bridge.started.every(s => s.access === 'read_only' && s.workspace === '/r/workspaces/forum')).toBe(true)
  expect(posts().map(p => [p.author, p.text, p.state])).toEqual([
    ['Jimmy', '@codex @puq capital of Italy?', 'sent'],
    ['codex', 'Rome.', 'done'],
    ['puq', 'Agreed, Rome.', 'done']
  ])
  expect(vi.mocked(bridge.api.writeForumTopic).mock.calls.at(-1)![0].markdown).toContain('Agreed, Rome.')
  expect($runningTopics.get()).toEqual({})
})

test('an agent @mentioning another wakes it, and ping-pong stops after 4 agent-woken turns', async () => {
  const bridge = fakeBridge({
    codex: ['@omp can you check?', '@omp again', '@omp and again'],
    omp: ['@codex done', '@codex done 2', '@codex done 3']
  })
  await postToTopic(deps(bridge.api), 't1', '@codex start', [])

  expect(bridge.started.map(s => s.agent_id)).toEqual(['codex', 'omp', 'codex', 'omp', 'codex'])
  expect(bridge.started[1]!.task).toContain('codex wrote: @omp can you check?')
  expect(posts().at(-1)).toMatchObject({ kind: 'system', text: 'Agents have replied 4 times; waiting for you.' })
})

test('the pending post records its Bridge task as soon as the task starts', async () => {
  const bridge = fakeBridge({ codex: ['hi'] })
  bridge.hold('task-1')
  const run = postToTopic(deps(bridge.api), 't1', '@codex hello', [])

  await vi.waitFor(() => expect(posts().at(-1)).toMatchObject({ state: 'pending', taskId: 'task-1', slot: 'caesar', text: 'codex is replying…' }))
  expect($runningTopics.get()).toEqual({ t1: 'codex' })
  bridge.release('task-1')
  await run
})

test('a new post stops the old chain after its current turn, and the agents never overlap', async () => {
  const bridge = fakeBridge({ codex: ['@omp look', 'second answer'], omp: ['omp reply'] })
  bridge.hold('task-1')
  const first = postToTopic(deps(bridge.api), 't1', '@codex one', [])
  await vi.waitFor(() => expect(bridge.started).toHaveLength(1))
  const second = postToTopic(deps(bridge.api), 't1', '@codex two', [])

  await new Promise(resolve => setTimeout(resolve, 10))
  expect(bridge.started).toHaveLength(1)
  bridge.release('task-1')
  await Promise.all([first, second])

  // The old chain's reply lands, but its @omp wake is dropped; the new post runs codex once.
  expect(bridge.started.map(s => s.agent_id)).toEqual(['codex', 'codex'])
  expect(posts().map(p => p.text)).toEqual(['@codex one', '@codex two', '@omp look', 'second answer'])
})

test('Stop lets the current reply land and wakes nobody else', async () => {
  const bridge = fakeBridge({ codex: ['@omp please'] })
  bridge.hold('task-1')
  const run = postToTopic(deps(bridge.api), 't1', '@codex go', [])
  await vi.waitFor(() => expect(bridge.started).toHaveLength(1))
  stopTopic('t1')
  bridge.release('task-1')
  await run

  expect(bridge.started.map(s => s.agent_id)).toEqual(['codex'])
  expect(posts().at(-1)).toMatchObject({ author: 'codex', text: '@omp please', state: 'done' })
  expect($runningTopics.get()).toEqual({})
})

test('a failed turn shows the Bridge reason and that agent is not woken again', async () => {
  const bridge = fakeBridge({ codex: ['@puq over to you'] }, { puq: 'round_cap_reached: 5 rounds used; ask Jimmy for a new grant' })
  await postToTopic(deps(bridge.api), 't1', '@puq @codex hi', [])

  expect(posts().find(p => p.author === 'puq')).toMatchObject({ state: 'failed', text: 'Could not answer: round_cap_reached: 5 rounds used; ask Jimmy for a new grant' })
  expect(bridge.started.map(s => s.agent_id)).toEqual(['puq', 'codex'])
})

test('@imperator answers first through the Workflow, then the agents', async () => {
  const bridge = fakeBridge({ codex: ['codex here'] })
  const order: string[] = []
  const ask = vi.fn(async () => {order.push('imperator'); return { ok: true, text: 'The Imperator speaks.' }})
  await postToTopic(deps(bridge.api, { imperator: { label: 'Augustus · Imperator (omp)', ask } }), 't1', '@imperator @codex plan?', [])

  expect(ask).toHaveBeenCalledWith('@imperator @codex plan?', expect.stringContaining('Release plan'))
  expect(posts().map(p => p.author)).toEqual(['Jimmy', 'Augustus · Imperator (omp)', 'codex'])
  expect(posts()[1]).toMatchObject({ kind: 'imperator', state: 'done' })
})

test('after a restart a pending reply is fetched by its task id', async () => {
  const bridge = fakeBridge({})
  vi.mocked(bridge.api.get).mockImplementation(async ({ task_id }) => ({ task_id, agent_id: 'codex', state: 'succeeded', terminal: true, result_text: 'Late but here.' }))
  updateForumBoard(board => ({ ...board, topics: [{ ...topic, posts: [
    { id: 'p', author: 'codex', kind: 'agent', text: 'codex is replying…', state: 'pending', at: 1, taskId: 'task-9', slot: 'caesar' }
  ] }] }))
  await resumePendingPosts(bridge.api)

  expect(bridge.api.get).toHaveBeenCalledWith(expect.objectContaining({ slot: 'caesar', task_id: 'task-9' }))
  expect(posts()[0]).toMatchObject({ text: 'Late but here.', state: 'done' })
})

test('after a restart a reply whose task the Bridge forgot is marked failed', async () => {
  const bridge = fakeBridge({})
  vi.mocked(bridge.api.get).mockRejectedValue(new Error('unknown_task: no such task_id'))
  updateForumBoard(board => ({ ...board, topics: [{ ...topic, posts: [
    { id: 'p', author: 'codex', kind: 'agent', text: 'codex is replying…', state: 'pending', at: 1, taskId: 'task-9', slot: 'caesar' }
  ] }] }))
  await resumePendingPosts(bridge.api)

  expect(posts()[0]).toMatchObject({ state: 'failed', text: 'No reply: the Bridge no longer has this task.' })
})

test('a pending reply without a task id loads as failed', () => {
  localStorage.setItem(FORUM_BOARD_KEY, JSON.stringify({ topics: [{ ...topic, posts: [
    { id: 'p', author: 'codex', kind: 'agent', text: 'codex is replying…', state: 'pending', at: 1 }
  ] }], readBy: {} }))

  expect(loadForumBoard().topics[0]!.posts[0]).toMatchObject({ state: 'failed' })
})

test('an agent woken by a long reply gets it clipped, inside the Bridge limit', async () => {
  const bridge = fakeBridge({ codex: ['r'.repeat(25_000) + ' @puq please check'] })
  await postToTopic(deps(bridge.api), 't1', '@codex review', [])

  const puqTurn = bridge.started.find(s => s.agent_id === 'puq')
  expect(puqTurn).toBeTruthy()
  expect(puqTurn!.task.length).toBeLessThan(2_200)
  expect(puqTurn!.task.startsWith('codex wrote: ')).toBe(true)
  expect(puqTurn!.context!.length).toBeLessThanOrEqual(19_000)
})

test('an agent is told about another topic\'s posts once, not on every turn', async () => {
  updateForumBoard(board => ({ ...board, topics: [...board.topics, { id: 't2', slug: 'builds', title: 'Builds', updatedAt: 5, posts: [
    { id: 'b', author: 'codex', kind: 'agent', text: 'the build is red', state: 'done', at: 5 }
  ] }] }))
  const bridge = fakeBridge({ puq: ['one', 'two'] })
  await postToTopic(deps(bridge.api), 't1', '@puq first', [])
  await postToTopic(deps(bridge.api), 't1', '@puq second', [])

  expect(bridge.started[0]!.context).toContain('the build is red')
  expect(bridge.started[1]!.context).not.toContain('the build is red')
})

test('a follow-up post keeps the agents the earlier post had not reached yet', async () => {
  const bridge = fakeBridge({ codex: ['A first'], omp: ['omp on C'], puq: ['puq on A vs B'] })
  bridge.hold('task-1')
  const first = postToTopic(deps(bridge.api), 't1', '@codex @puq @omp compare A vs B', [])
  await vi.waitFor(() => expect(bridge.started).toHaveLength(1))
  const second = postToTopic(deps(bridge.api), 't1', '@omp also consider C', [])
  bridge.release('task-1')
  await Promise.all([first, second])

  expect(bridge.started.map(s => s.agent_id)).toEqual(['codex', 'omp', 'puq'])
  expect(bridge.started[2]!.task).toBe('@codex @puq @omp compare A vs B')
})

test('three quick posts: the middle one is still answered', async () => {
  const bridge = fakeBridge({ codex: ['x'], puq: ['y'], omp: ['z'] })
  bridge.hold('task-1')
  const runs = [postToTopic(deps(bridge.api), 't1', '@codex x', [])]
  await vi.waitFor(() => expect(bridge.started).toHaveLength(1))
  runs.push(postToTopic(deps(bridge.api), 't1', '@puq y', []))
  runs.push(postToTopic(deps(bridge.api), 't1', '@omp z', []))
  bridge.release('task-1')
  await Promise.all(runs)

  expect(bridge.started.map(s => s.agent_id).sort()).toEqual(['codex', 'omp', 'puq'])
})

test('a reply slower than the wait limit stays pending and lands when it finishes', async () => {
  const bridge = fakeBridge({ codex: ['late answer'], puq: ['quick'] })
  let codexPolls = 0
  const get = vi.mocked(bridge.api.get).getMockImplementation()!
  vi.mocked(bridge.api.get).mockImplementation(async input => {
    if (input.task_id === 'task-1' && ++codexPolls < 4) {return { task_id: 'task-1', agent_id: 'codex', state: 'running', terminal: false }}

    return get(input)
  })
  let codexWhenPuqStarted = ''
  const start = vi.mocked(bridge.api.start).getMockImplementation()!
  vi.mocked(bridge.api.start).mockImplementation(async input => {
    if (input.agent_id === 'puq') {codexWhenPuqStarted = posts().find(p => p.author === 'codex')?.state ?? ''}

    return start(input)
  })
  await postToTopic(deps(bridge.api, { waitLimitMs: 0 }), 't1', '@codex @puq go', [])

  expect(bridge.started.map(s => s.agent_id)).toEqual(['codex', 'puq'])
  expect(codexWhenPuqStarted).toBe('pending')
  await vi.waitFor(() => expect(posts().find(p => p.author === 'codex')).toMatchObject({ state: 'done', text: 'late answer' }))
})

test('Stop discards the queued wakes; the next post does not bring them back', async () => {
  const bridge = fakeBridge({ codex: ['codex reply'], omp: ['omp reply'] })
  bridge.hold('task-1')
  const first = postToTopic(deps(bridge.api), 't1', '@codex @puq first', [])
  await vi.waitFor(() => expect(bridge.started).toHaveLength(1))
  stopTopic('t1')
  bridge.release('task-1')
  await first
  await postToTopic(deps(bridge.api), 't1', '@omp only you', [])

  expect(bridge.started.map(s => s.agent_id)).toEqual(['codex', 'omp'])
})

test('an unreachable Bridge marks the waiting reply instead of leaving it silent', async () => {
  const bridge = fakeBridge({ codex: ['late'] })
  vi.mocked(bridge.api.get).mockRejectedValue(new Error('connect ECONNREFUSED bridge.sock'))
  updateForumBoard(board => ({ ...board, topics: [{ ...topic, posts: [
    { id: 'p', author: 'codex', kind: 'agent', text: 'codex is replying…', state: 'pending', at: 1, taskId: 'task-9', slot: 'caesar' }
  ] }] }))
  await resumePendingPosts(bridge.api)

  expect(posts()[0]).toMatchObject({ state: 'pending', taskId: 'task-9' })
  expect(posts()[0]!.text).toContain('The Bridge could not be reached')
  expect(posts()[0]!.text).toContain('ECONNREFUSED')
})
