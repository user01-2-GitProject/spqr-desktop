import { atom } from 'nanostores'

export type ForumTeamMember = { slot: string; agentId: string }

type SavedRoomTeams = { version: 1; rooms: Record<string, ForumTeamMember[]> }

const STORAGE_KEY = 'spqr.game.forum-room-teams-v1'

function isMember(value: unknown): value is ForumTeamMember {
  return typeof value === 'object' && value !== null
    && typeof (value as ForumTeamMember).slot === 'string' && Boolean((value as ForumTeamMember).slot)
    && typeof (value as ForumTeamMember).agentId === 'string' && Boolean((value as ForumTeamMember).agentId)
}

function loadRoomTeams(): Record<string, ForumTeamMember[]> {
  if (typeof window === 'undefined') {return {}}

  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null')

    if (typeof value !== 'object' || value === null || (value as SavedRoomTeams).version !== 1
      || typeof (value as SavedRoomTeams).rooms !== 'object' || (value as SavedRoomTeams).rooms === null) {return {}}

    const rooms = (value as SavedRoomTeams).rooms

    if (Object.entries(rooms).some(([roomId, members]) => !roomId || !Array.isArray(members) || members.some(member => !isMember(member)))) {return {}}

    return Object.fromEntries(Object.entries(rooms).map(([roomId, members]) => [roomId, dedupe(members)]))
  } catch {
    return {}
  }
}

function dedupe(members: ForumTeamMember[]): ForumTeamMember[] {
  const seen = new Set<string>()

  return members.filter(member => {
    const key = JSON.stringify([member.slot, member.agentId])

    if (seen.has(key)) {return false}
    seen.add(key)

    return true
  })
}

export const $forumRoomTeams = atom<Record<string, ForumTeamMember[]>>(loadRoomTeams())

function persistRoomTeams(rooms: Record<string, ForumTeamMember[]>): void {
  if (typeof window === 'undefined') {return}

  try {
    const saved: SavedRoomTeams = { version: 1, rooms }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
  } catch {
    // The current session remains usable if browser storage is unavailable or full.
  }
}

$forumRoomTeams.listen(persistRoomTeams)

export function forumRoomTeamIncludes(roomId: string | null, member: ForumTeamMember): boolean {
  return Boolean(roomId && ($forumRoomTeams.get()[roomId] ?? []).some(item => item.slot === member.slot && item.agentId === member.agentId))
}

export function setForumRoomTeamMember(roomId: string, member: ForumTeamMember, allowed: boolean): void {
  if (!roomId || !isMember(member)) {return}

  const current = $forumRoomTeams.get()
  const members = current[roomId] ?? []
  const next = allowed
    ? dedupe([...members, member])
    : members.filter(item => item.slot !== member.slot || item.agentId !== member.agentId)

  if (next.length === members.length && next.every((item, index) => item.slot === members[index]?.slot && item.agentId === members[index]?.agentId)) {return}

  $forumRoomTeams.set({ ...current, [roomId]: next })
}

export function replaceForumRoomTeams(rooms: Record<string, ForumTeamMember[]>): void {
  const validRooms = Object.fromEntries(Object.entries(rooms).flatMap(([roomId, members]) => {
    if (!roomId || !Array.isArray(members) || members.some(member => !isMember(member))) {return []}

    return members.length ? [[roomId, dedupe(members)]] : []
  }))

  $forumRoomTeams.set(validRooms)
}

export function resetForumRoomTeams(): void {
  $forumRoomTeams.set({})
}
