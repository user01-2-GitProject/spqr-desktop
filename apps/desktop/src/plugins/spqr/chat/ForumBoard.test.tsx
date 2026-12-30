// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { BridgeApi } from '../bridge/types'
import { resetForumEntities } from '../game/entities'

import { $forumBoard, $forumSaveError, forumUnreadCount, JIMMY, updateForumBoard } from './board'
import { $runningTopics } from './board-runner'
import { ForumBoard } from './ForumBoard'

const ids = ['codex', 'omp', 'puq']

/** Replies per agent; an agent listed in `held` waits until release(agent). */
function bridge(replies: Record<string, string>, held: string[] = []) {
  const waiting = new Map<string, () => void>()
  const api = {
    status: vi.fn(async () => ({ daemonRunning: true, scriptFound: true, configDir: '', repo: '/repo', defaultWorkspace: '/work', forumWorkspace: '/work/forum', slots: ['spqr-desktop'] })),
    agents: vi.fn(async () => ({ max_timeout_seconds: 60, agents: ids.map(id => ({ id, adapter: 'omp', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] })) })),
    start: vi.fn(async (input: { agent_id: string }) => ({ task_id: `t-${input.agent_id}`, agent_id: input.agent_id, state: 'queued', terminal: false })),
    get: vi.fn(async ({ task_id }: { task_id: string }) => {
      const agent = task_id.slice(2)

      if (held.includes(agent)) {await new Promise<void>(resolve => waiting.set(agent, resolve))}

      return { task_id, agent_id: agent, state: 'succeeded', terminal: true, result_text: replies[agent] ?? 'ok' }
    }),
    jobs: vi.fn(async () => []),
    writeForumTopic: vi.fn(async () => ({ path: '/work/forum/general.md' }))
  } as unknown as BridgeApi

  return { api, release: (agent: string) => {held.splice(held.indexOf(agent), 1); waiting.get(agent)?.()} }
}

beforeEach(() => {
  // The person is looking at SPQR unless a test says otherwise (jsdom reports no focus).
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  localStorage.clear()
  $runningTopics.set({})
  updateForumBoard(() => ({ topics: [{ id: 'topic-general', slug: 'general', title: 'General', posts: [], updatedAt: 0 }], readBy: {} }))
})

afterEach(() => {
  cleanup()
  resetForumEntities()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function type(text: string, topic = 'General') {
  fireEvent.change(await screen.findByRole('textbox', { name: `Reply to ${topic}` }), { target: { value: text } })
}

test('starts a topic and opens it', async () => {
  render(<ForumBoard api={bridge({}).api} />)
  expect(await screen.findByRole('button', { name: /General/ })).toBeTruthy()

  fireEvent.change(screen.getByRole('textbox', { name: 'New topic title' }), { target: { value: 'Release plan' } })
  fireEvent.click(screen.getByRole('button', { name: 'Start topic' }))

  expect(await screen.findByRole('textbox', { name: 'Reply to Release plan' })).toBeTruthy()
  expect($forumBoard.get().topics.map(t => t.slug)).toEqual(['general', 'release-plan'])
})

test('shows who a post will wake before it is sent', async () => {
  render(<ForumBoard api={bridge({}).api} />)
  await screen.findByRole('button', { name: 'codex' })

  await type('@codex @puq hello')
  expect(screen.getByRole('status').textContent).toBe('Will wake: codex, puq')
  await type('@everyone hello')
  expect(screen.getByRole('status').textContent).toBe('Will wake: codex, omp, puq')
})

test('agents reply one at a time and their posts appear in order', async () => {
  const fake = bridge({ codex: 'Rome.', puq: 'Agreed.' }, ['codex'])
  render(<ForumBoard api={fake.api} />)
  await screen.findByRole('button', { name: 'codex' })
  await type('@codex @puq capital of Italy?')
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))

  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('codex is replying…'))
  expect(fake.api.start).toHaveBeenCalledTimes(1)
  act(() => fake.release('codex'))

  const log = await screen.findByRole('log')
  await within(log).findByText('Agreed.')
  expect(within(log).getAllByRole('article').map(a => a.textContent)).toEqual([
    'Jimmy@codex @puq capital of Italy?', 'codexRome.', 'puqAgreed.'
  ])
})

test('a topic with unread agent posts shows a dot until it is opened', async () => {
  updateForumBoard(board => ({
    ...board,
    topics: [...board.topics, { id: 'topic-builds', slug: 'builds', title: 'Builds', updatedAt: 5, posts: [
      { id: 'p', author: 'codex', kind: 'agent', text: 'the build is red', state: 'done', at: 5 }
    ] }]
  }))
  render(<ForumBoard api={bridge({}).api} />)

  const builds = await screen.findByRole('button', { name: /Builds/ })
  expect(within(builds).getByLabelText('unread')).toBeTruthy()
  expect(forumUnreadCount($forumBoard.get())).toBe(1)

  fireEvent.click(builds)
  await waitFor(() => expect(forumUnreadCount($forumBoard.get())).toBe(0))
  expect(within(screen.getByRole('button', { name: /Builds/ })).queryByLabelText('unread')).toBeNull()
  expect($forumBoard.get().readBy[JIMMY]?.['topic-builds']).toBe(5)
})

test('an agent post raises a desktop notification while SPQR is in the background', async () => {
  const shown: Array<[string, NotificationOptions | undefined]> = []
  class FakeNotification {
    static permission = 'granted'
    static requestPermission = vi.fn(async () => 'granted')
    constructor(title: string, options?: NotificationOptions) {shown.push([title, options])}
  }
  vi.stubGlobal('Notification', FakeNotification)
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)

  render(<ForumBoard api={bridge({ codex: 'All green.' }).api} />)
  await screen.findByRole('button', { name: 'codex' })
  await type('@codex status?')
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))

  await waitFor(() => expect(shown).toEqual([['Forum · General', { body: 'codex: All green.' }]]))
})

test('Stop ends the chain after the current reply', async () => {
  const fake = bridge({ codex: '@puq your turn' }, ['codex'])
  render(<ForumBoard api={fake.api} />)
  await screen.findByRole('button', { name: 'codex' })
  await type('@codex go')
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))

  fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))
  act(() => fake.release('codex'))

  await screen.findByText('@puq your turn')
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull())
  expect(fake.api.start).toHaveBeenCalledTimes(1)
})

test('replies that land while the Forum is hidden stay unread and are announced', async () => {
  const shown: string[] = []
  class FakeNotification {
    static permission = 'granted'
    static requestPermission = vi.fn(async () => 'granted')
    constructor(title: string) {shown.push(title)}
  }
  vi.stubGlobal('Notification', FakeNotification)
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const fake = bridge({ codex: 'Done.' })
  const view = render(<ForumBoard api={fake.api} visible={false} />)
  await screen.findByRole('button', { name: 'codex' })
  await type('@codex review X')
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))

  await waitFor(() => expect(shown).toEqual(['Forum · General']))
  expect(forumUnreadCount($forumBoard.get())).toBe(1)

  view.rerender(<ForumBoard api={fake.api} visible />)
  await waitFor(() => expect(forumUnreadCount($forumBoard.get())).toBe(0))
})

test('a failed save shows in the Forum', async () => {
  render(<ForumBoard api={bridge({}).api} />)
  act(() => $forumSaveError.set('The Forum could not be saved: storage is full.'))

  expect(await screen.findByRole('alert')).toBeTruthy()
  act(() => $forumSaveError.set(''))
})

test('replies that land while SPQR is in the background stay unread until it is focused again', async () => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  render(<ForumBoard api={bridge({ codex: 'Back.' }).api} />)
  await screen.findByRole('button', { name: 'codex' })
  await type('@codex ping')
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))

  await screen.findByText('Back.')
  expect(forumUnreadCount($forumBoard.get())).toBe(1)

  focus.mockReturnValue(true)
  act(() => {window.dispatchEvent(new Event('focus'))})
  await waitFor(() => expect(forumUnreadCount($forumBoard.get())).toBe(0))
})

test('an agent that is picked or named while it is off is shown as off, and is not woken', async () => {
  const { api } = bridge({})
  const answer = await api.agents('spqr-desktop')
  vi.mocked(api.agents).mockResolvedValue({ ...answer, agents: answer.agents.map(agent => agent.id === 'codex' ? { ...agent, enabled: false, status: 'off' } : agent) })
  localStorage.setItem('spqr:forum:recipients:v1', JSON.stringify(['codex', 'omp']))
  render(<ForumBoard api={api} />)
  const off = 'codex is off. Turn it on in Party.'

  expect((await screen.findByRole('note')).textContent).toBe(off)
  fireEvent.click(screen.getByRole('button', { name: 'codex (off)' }))
  expect(screen.queryByRole('note')).toBeNull()
  expect(screen.queryByRole('button', { name: 'codex (off)' })).toBeNull()

  await type('@codex @puq hello')
  expect(screen.getByRole('note').textContent).toBe(off)
  expect(screen.getByRole('status').textContent).toBe('Will wake: puq')
  await type('@everyone hello')
  expect(screen.queryByRole('note')).toBeNull()
})
