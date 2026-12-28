// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'

import type { ForumBoard } from './chat/board'
import { previewPosts } from './PreviewPane'

const board: ForumBoard = {
  readBy: {},
  topics: [
    {
      id: 't1',
      slug: 'orders',
      title: 'Orders',
      updatedAt: 3,
      posts: [
        { id: 'p1', author: 'iggy', kind: 'agent', text: 'old iggy', state: 'done', at: 1, slot: 'claude' },
        { id: 'p2', author: 'codex', kind: 'agent', text: 'codex note', state: 'done', at: 3, slot: 'codex' },
        { id: 'p3', author: 'someone', kind: 'agent', text: 'via slot', state: 'pending', at: 2, slot: 'claude' }
      ]
    }
  ]
}

describe('previewPosts', () => {
  it('shows the selected agent newest first, matching by author or slot', () => {
    expect(previewPosts(board, 'iggy', 'claude').map(post => post.id)).toEqual(['p3', 'p1'])
  })

  it('falls back to the latest Forum output when the agent has none', () => {
    expect(previewPosts(board, 'nobody', 'none').map(post => post.id)).toEqual(['p2', 'p3', 'p1'])
    expect(previewPosts(board, null, null, 1)[0]?.topic).toBe('Orders')
  })
})
