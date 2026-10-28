import { atom } from 'nanostores'

import { FORUM_WORLD } from './model/forum'
import { $forumWorld } from './model/forum-store'

const STORAGE_KEY = 'spqr.game.forum-seals-v1'
const trunkRoomId = FORUM_WORLD.design.navigation.spawnRoom

function loadSealedRooms(): string[] {
  if (typeof window === 'undefined') {return []}

  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    const value: unknown = saved ? JSON.parse(saved) : []

    if (!Array.isArray(value)) {return []}

    return [...new Set(value.filter((id): id is string => typeof id === 'string'
      && canSealForumRoom(id)))]
  } catch {
    return []
  }
}

/** Design-room IDs currently sealed by their airlock. The spawn room stays open. */
export const $forumSealedRooms = atom<string[]>(loadSealedRooms())

$forumSealedRooms.listen(rooms => {
  if (typeof window === 'undefined') {return}

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rooms))
  } catch {
    // Sealing remains available for this session if storage is unavailable.
  }
})

export function canSealForumRoom(roomId: string): boolean {
  const zoneId = $forumWorld.get().zoneIdByDesignId[roomId]
  return Boolean(zoneId && $forumWorld.get().presentationByZone[zoneId]?.kind !== 'corridor'
    && roomId !== trunkRoomId && zoneId !== $forumWorld.get().station.meta.spawnRoomId)
}

export function setForumRoomSealed(roomId: string, sealed: boolean): boolean {
  if (!canSealForumRoom(roomId)) {return false}

  const current = $forumSealedRooms.get()
  const next = sealed
    ? current.includes(roomId) ? current : [...current, roomId]
    : current.filter(id => id !== roomId)

  if (next !== current) {$forumSealedRooms.set(next)}

  return true
}

export function forumSealedZoneIds(): Set<string> {
  return new Set($forumSealedRooms.get()
    .filter(canSealForumRoom)
    .map(roomId => $forumWorld.get().zoneIdByDesignId[roomId])
    .filter((zoneId): zoneId is string => Boolean(zoneId)))
}
