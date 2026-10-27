// @vitest-environment jsdom

import { afterEach, expect, test } from 'vitest'

import { $forumRoomTeams, forumRoomTeamIncludes, resetForumRoomTeams, setForumRoomTeamMember } from './room-policy'

afterEach(() => {
  resetForumRoomTeams()
  window.localStorage.clear()
})

test('room teams deny by default and match the complete slot and agent identity', () => {
  expect(forumRoomTeamIncludes('atrium', { slot: 'caesar', agentId: 'codex' })).toBe(false)

  setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'codex' }, true)

  expect(forumRoomTeamIncludes('atrium', { slot: 'caesar', agentId: 'codex' })).toBe(true)
  expect(forumRoomTeamIncludes('atrium', { slot: 'iggy', agentId: 'codex' })).toBe(false)
  expect(forumRoomTeamIncludes('basilica', { slot: 'caesar', agentId: 'codex' })).toBe(false)
})

test('room team membership persists and removing a member leaves other room teams intact', () => {
  setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'codex' }, true)
  setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'omp' }, true)
  setForumRoomTeamMember('basilica', { slot: 'iggy', agentId: 'codex' }, true)
  setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'codex' }, false)

  expect($forumRoomTeams.get().atrium).toEqual([{ slot: 'caesar', agentId: 'omp' }])
  expect(JSON.parse(window.localStorage.getItem('spqr.game.forum-room-teams-v1') ?? 'null')).toMatchObject({
    version: 1,
    rooms: {
      atrium: [{ slot: 'caesar', agentId: 'omp' }],
      basilica: [{ slot: 'iggy', agentId: 'codex' }]
    }
  })
})
