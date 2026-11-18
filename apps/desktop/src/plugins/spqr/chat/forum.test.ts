// @vitest-environment jsdom

import { beforeEach, expect, test } from 'vitest'

import { FORUM_TRANSCRIPT_KEY, forumContext, IMPERATOR, loadForumTranscript, mentionedRecipients, planForumMessage, type ForumMessage } from './forum'

beforeEach(() => localStorage.clear())

const agents = ['codex', 'omp', 'omp-local', 'puq', 'iggy']

test('finds @mentions of known agents, case-insensitive, ignoring emails and punctuation', () => {
  expect(mentionedRecipients('@Codex and @omp-local, what about mail@puq.com?', agents)).toEqual(['codex', 'omp-local'])
  expect(mentionedRecipients('ask @imperator.', [IMPERATOR, ...agents])).toEqual([IMPERATOR])
  expect(mentionedRecipients('no mentions here', agents)).toEqual([])
})

test('plans recipients: mentions win, unavailable agents and a not-ready Imperator are skipped', () => {
  expect(planForumMessage('hi', ['codex', IMPERATOR, 'ghost'], agents, true)).toEqual({ imperator: true, agents: ['codex'], dropped: [] })
  expect(planForumMessage('hi @omp', ['codex'], agents, true)).toEqual({ imperator: false, agents: ['omp'], dropped: [] })
  expect(planForumMessage('hi', [IMPERATOR], agents, false)).toEqual({ imperator: false, agents: [], dropped: [] })
  expect(planForumMessage('hi', agents, agents, false).dropped).toEqual(['puq', 'iggy'])
})

test('context carries only finished turns, newest twelve', () => {
  const history: ForumMessage[] = Array.from({ length: 15 }, (_, index) => ({
    id: String(index), author: 'Jimmy', kind: 'you', text: `m${index}`, state: 'sent', at: index
  }))
  history.push({ id: 'p', author: 'codex', kind: 'agent', text: 'Thinking…', state: 'pending', at: 99 })
  const context = forumContext('omp', history)

  expect(context).toContain('You are omp')
  expect(context).not.toContain('m2\n')
  expect(context).toContain('Jimmy: m3')
  expect(context).toContain('Jimmy: m14')
  expect(context).not.toContain('Thinking')
})

test('a reply still pending when SPQR closed loads as failed, not as forever pending', () => {
  localStorage.setItem(FORUM_TRANSCRIPT_KEY, JSON.stringify([
    { id: 'a', author: 'codex', kind: 'agent', text: 'Thinking…', state: 'pending', at: 1 }
  ]))

  expect(loadForumTranscript()[0]).toMatchObject({ state: 'failed' })
  localStorage.setItem(FORUM_TRANSCRIPT_KEY, '{broken')
  expect(loadForumTranscript()).toEqual([])
})

test('a long conversation stays inside the Bridge context limit', () => {
  const history: ForumMessage[] = Array.from({ length: 12 }, (_, index) => ({
    id: String(index), author: 'codex', kind: 'agent', text: `${index}:` + 'x'.repeat(5_000), state: 'done', at: index
  }))
  history.push({ id: 'last', author: 'Jimmy', kind: 'you', text: 'short question', state: 'sent', at: 99 })
  const context = forumContext('omp', history)

  expect(context.length).toBeLessThan(9_000)
  expect(context).toContain('Jimmy: short question')
  expect(context).toContain('[…]')
})
