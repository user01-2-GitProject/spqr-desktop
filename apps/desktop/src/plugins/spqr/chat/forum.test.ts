// @vitest-environment jsdom

import { beforeEach, expect, test } from 'vitest'

import { FORUM_TRANSCRIPT_KEY, IMPERATOR, loadForumTranscript, mentionedRecipients } from './forum'

beforeEach(() => localStorage.clear())

const agents = ['codex', 'omp', 'omp-local', 'puq', 'iggy']

test('finds @mentions of known agents, case-insensitive, ignoring emails and punctuation', () => {
  expect(mentionedRecipients('@Codex and @omp-local, what about mail@puq.com?', agents)).toEqual(['codex', 'omp-local'])
  expect(mentionedRecipients('ask @imperator.', [IMPERATOR, ...agents])).toEqual([IMPERATOR])
  expect(mentionedRecipients('no mentions here', agents)).toEqual([])
})

test('a reply still pending when SPQR closed loads as failed, not as forever pending', () => {
  localStorage.setItem(FORUM_TRANSCRIPT_KEY, JSON.stringify([
    { id: 'a', author: 'codex', kind: 'agent', text: 'Thinking…', state: 'pending', at: 1 }
  ]))

  expect(loadForumTranscript()[0]).toMatchObject({ state: 'failed' })
  localStorage.setItem(FORUM_TRANSCRIPT_KEY, '{broken')
  expect(loadForumTranscript()).toEqual([])
})
