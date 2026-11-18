// @vitest-environment jsdom

import { beforeEach, expect, test, vi } from 'vitest'

import {
  $forumBoard,
  $forumSaveError,
  agentContext,
  BOARD_STORE_CHARS,
  agentWakes,
  FORUM_BOARD_KEY,
  type ForumBoard,
  forumUnreadCount,
  type ForumPost,
  type ForumTopic,
  JIMMY,
  loadForumBoard,
  markOthersRead,
  markRead,
  STORE_CHARS,
  topicMarkdown,
  topicSlug,
  unreadDigest,
  updateForumBoard,
  wakeList
} from './board'
import { FORUM_TRANSCRIPT_KEY } from './forum'

beforeEach(() => localStorage.clear())

const A = ['codex', 'omp', 'omp-local', 'puq', 'iggy']

const post = (id: string, author: string, text: string, at: number, extra: Partial<ForumPost> = {}): ForumPost => ({
  id, author, kind: author === 'Jimmy' ? 'you' : 'agent', text, state: author === 'Jimmy' ? 'sent' : 'done', at, ...extra
})
const topic = (id: string, posts: ForumPost[], title = id): ForumTopic => ({
  id, slug: id, title, posts, updatedAt: posts.at(-1)?.at ?? 0
})

test('explicit @mentions wake every named agent, beyond the chip cap of 3', () => {
  expect(wakeList('hi @codex @puq', [], A, true)).toEqual({ imperator: false, agents: ['codex', 'puq'] })
  expect(wakeList('@codex @omp @omp-local @puq look', [], A, true).agents).toEqual(['codex', 'omp', 'omp-local', 'puq'])
})

test('@everyone and @all wake every available agent', () => {
  expect(wakeList('@everyone go', [], A, false).agents).toEqual(A)
  expect(wakeList('@all go', ['codex'], A, false).agents).toEqual(A)
})

test('without mentions the selected chips wake, at most 3', () => {
  expect(wakeList('hi', A, A, true).agents).toEqual(['codex', 'omp', 'omp-local'])
  expect(wakeList('hi', ['ghost', 'puq'], A, true).agents).toEqual(['puq'])
})

test('@imperator wakes the Imperator only when it is ready', () => {
  expect(wakeList('hi @imperator', [], A, true)).toEqual({ imperator: true, agents: [] })
  expect(wakeList('hi @imperator', [], A, false).imperator).toBe(false)
})

test('an agent reply wakes the other agents it mentions, never itself, emails or unknown names', () => {
  expect(agentWakes('thanks @omp, also mail@puq.com and @codex and @ghost', 'codex', A)).toEqual(['omp'])
  expect(agentWakes('@everyone listen', 'codex', A)).toEqual([])
})

test('topic slugs are safe and unique', () => {
  expect(topicSlug('Release Plan!', ['release-plan'])).toBe('release-plan-2')
  expect(topicSlug('Release Plan!', ['release-plan', 'release-plan-2'])).toBe('release-plan-3')
  for (const title of ['../../etc', '/', 'É'.repeat(200), '']) {
    expect(topicSlug(title, [])).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/)
  }
})

test('agent context carries the last 6 finished posts, the file pointer, and clips long posts', () => {
  const posts = Array.from({ length: 10 }, (_, i) => post(`p${i}`, 'Jimmy', `m${i}`, i))
  posts.push(post('long', 'codex', 'x'.repeat(5_000), 20))
  posts.push(post('wait', 'omp', 'omp is replying…', 21, { state: 'pending' }))
  const t = topic('release-plan', posts, 'Release plan')
  const context = agentContext('puq', t, { topics: [t], readBy: {} })

  expect(context).toContain('You are puq')
  expect(context).toContain('Release plan')
  expect(context).toContain('The whole topic is the file release-plan.md in your workspace (the Forum folder)')
  expect(context).not.toContain('forum/release-plan.md')
  expect(context).not.toContain('Jimmy: m4\n')
  expect(context).toContain('Jimmy: m5')
  expect(context).toContain('Jimmy: m9')
  expect(context).toContain('[…]')
  expect(context).not.toContain('is replying')
  expect(context.length).toBeLessThan(6_000)
})

test('agents are told about unread posts in other topics until they read them', () => {
  const here = topic('here', [post('a', 'Jimmy', 'hello', 1)])
  const there = topic('there', [post('b', 'codex', 'the build is red', 5)], 'Builds')
  let board: ForumBoard = { topics: [here, there], readBy: {} }

  expect(unreadDigest('puq', board, 'here')).toContain('New on the Forum since you last looked:')
  expect(unreadDigest('puq', board, 'here')).toContain('"Builds" (there.md)')
  expect(unreadDigest('puq', board, 'here')).toContain('the build is red')
  expect(agentContext('puq', here, board)).toContain('the build is red')

  board = markRead(board, 'puq', 'there', 5)
  expect(unreadDigest('puq', board, 'here')).toBe('')
})

test('Jimmy\'s unread count covers agent posts newer than his read marker', () => {
  const t = topic('t', [post('a', 'Jimmy', 'q', 1), post('b', 'codex', 'a1', 2), post('c', 'puq', 'a2', 3)])
  const board: ForumBoard = { topics: [t], readBy: { [JIMMY]: { t: 2 } } }

  expect(forumUnreadCount(board)).toBe(1)
  expect(forumUnreadCount(markRead(board, JIMMY, 't', 3))).toBe(0)
})

test('the old chat transcript becomes the General topic', () => {
  localStorage.setItem(FORUM_TRANSCRIPT_KEY, JSON.stringify([
    { id: 'a', author: 'Jimmy', kind: 'you', text: 'hi', state: 'sent', at: 1 },
    { id: 'b', author: 'codex', kind: 'agent', text: 'hello', state: 'done', at: 2 }
  ]))
  const board = loadForumBoard()

  expect(board.topics).toHaveLength(1)
  expect(board.topics[0]).toMatchObject({ slug: 'general', title: 'General' })
  expect(board.topics[0]!.posts.map(p => p.text)).toEqual(['hi', 'hello'])
})

test('a stored board loads; pending posts keep their task id for resuming', () => {
  const t = topic('t', [post('a', 'codex', 'codex is replying…', 1, { state: 'pending', taskId: 'task-1', slot: 's' })])
  localStorage.setItem(FORUM_BOARD_KEY, JSON.stringify({ topics: [t], readBy: {} }))

  expect(loadForumBoard().topics[0]!.posts[0]).toMatchObject({ state: 'pending', taskId: 'task-1' })
  localStorage.setItem(FORUM_BOARD_KEY, '{broken')
  expect(loadForumBoard().topics.map(x => x.slug)).toEqual(['general'])
})

test('topic markdown lists finished posts under the title', () => {
  const t = topic('t', [post('a', 'Jimmy', 'q', Date.UTC(2026, 10, 18)), post('b', 'omp', 'thinking', 2, { state: 'pending' })], 'Release plan')
  const markdown = topicMarkdown(t)

  expect(markdown.startsWith('# Release plan\n')).toBe(true)
  expect(markdown).toContain('**Jimmy** (2026-11-18T00:00:00.000Z): q')
  expect(markdown).not.toContain('thinking')
})

test('a direct agent turn stays inside the Bridge context limit, however many topics are unread', () => {
  const here = topic('here', Array.from({ length: 6 }, (_, i) => post(`p${i}`, 'codex', 'y'.repeat(5_000), i + 1)))
  const others = Array.from({ length: 30 }, (_, i) => topic(`o${i}`, [post(`o${i}`, 'omp', 'z'.repeat(5_000), 100 + i)], `Other ${i}`))
  const context = agentContext('puq', here, { topics: [here, ...others], readBy: {} })

  expect(context.length).toBeLessThanOrEqual(19_000)
  expect(context).toContain('and 25 more topics')
  expect(context).toContain('The whole topic is the file here.md')
})

test('marking the other topics read clears the digest the agent was shown', () => {
  const here = topic('here', [post('a', 'Jimmy', 'hello', 1)])
  const there = topic('there', [post('b', 'codex', 'news', 5)])
  const board = markOthersRead({ topics: [here, there], readBy: {} }, 'puq', 'here')

  expect(unreadDigest('puq', board, 'here')).toBe('')
  expect(board.readBy.puq?.here).toBeUndefined()
})

test('stored posts are clipped and the stored board stays under its size budget', () => {
  const big = Array.from({ length: 20 }, (_, t) => topic(`t${t}`, Array.from({ length: 20 }, (_, i) => post(`${t}-${i}`, 'codex', 'w'.repeat(30_000), t * 100 + i))))
  updateForumBoard(() => ({ topics: big, readBy: {} }))
  const stored = localStorage.getItem(FORUM_BOARD_KEY)!

  expect(stored.length).toBeLessThanOrEqual(BOARD_STORE_CHARS)
  expect($forumBoard.get().topics.at(-1)!.posts.at(-1)!.text.length).toBeLessThanOrEqual(STORE_CHARS + 40)
  // The newest posts survive; the oldest go first.
  expect($forumBoard.get().topics.at(-1)!.posts.at(-1)!.id).toBe('19-19')
})

test('a failed save is reported, not swallowed', () => {
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {throw new Error('QuotaExceededError')})
  updateForumBoard(board => board)

  expect($forumSaveError.get()).toContain('could not be saved')
  vi.restoreAllMocks()
  updateForumBoard(board => board)
  expect($forumSaveError.get()).toBe('')
})

test('a huge topic file drops its oldest posts instead of failing', () => {
  const t = topic('t', Array.from({ length: 300 }, (_, i) => post(`p${i}`, 'codex', 'q'.repeat(10_000), i)))
  const markdown = topicMarkdown(t)

  expect(markdown.length).toBeLessThanOrEqual(1_900_000)
  expect(markdown).toContain('[earlier posts cut')
  expect(markdown.endsWith('q'.repeat(100) + '\n')).toBe(true)
})

test('trimming a full board keeps the newest posts of every topic, even quiet ones', () => {
  const quiet = topic('quiet', Array.from({ length: 8 }, (_, i) => post(`q${i}`, 'codex', 'a'.repeat(1_000), i)))
  const busy = Array.from({ length: 10 }, (_, t) => topic(`b${t}`, Array.from({ length: 30 }, (_, i) => post(`b${t}-${i}`, 'omp', 'w'.repeat(20_000), 1_000 + t * 100 + i))))
  updateForumBoard(() => ({ topics: [quiet, ...busy], readBy: {} }))
  const kept = $forumBoard.get().topics.find(t => t.id === 'quiet')!.posts.map(p => p.id)

  expect(kept).toEqual(['q3', 'q4', 'q5', 'q6', 'q7'])
  expect(localStorage.getItem(FORUM_BOARD_KEY)!.length).toBeLessThanOrEqual(BOARD_STORE_CHARS)
})
