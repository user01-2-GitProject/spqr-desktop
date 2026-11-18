// @vitest-environment jsdom

import { afterEach, expect, test, vi } from 'vitest'

import { $forumSealedRooms, canSealForumRoom, forumSealedZoneIds, setForumRoomSealed } from './doors'
import { FORUM_WORLD } from './model/forum'
import { $forumGameState, $forumTaskRoom, advanceForumRoute, forumDestinationPoint, resetForumGame, routeForumTo } from './navigation'

afterEach(() => {
  resetForumGame()
  $forumSealedRooms.set([])
  window.localStorage.clear()
})

test('sealing a room closes its boundary seams and blocks routes into it', () => {
  const roomId = 'basilica'
  const zoneId = FORUM_WORLD.zoneIdByDesignId[roomId]
  const seam = FORUM_WORLD.projection.doorSeams.find(([a, b]) =>
    FORUM_WORLD.projection.zoneAt(a) === zoneId || FORUM_WORLD.projection.zoneAt(b) === zoneId
  )
  const destinationBounds = zoneId ? FORUM_WORLD.projection.zones[zoneId] : null

  expect(seam).toBeTruthy()
  expect(destinationBounds).toBeTruthy()

  if (!seam || !destinationBounds || !zoneId) {return}
  const [from, to] = seam
  const destination = FORUM_WORLD.projection.localToWorld({
    x: Math.floor((destinationBounds.x1 + destinationBounds.x2) / 2),
    y: Math.floor((destinationBounds.y1 + destinationBounds.y2) / 2)
  })

  expect(FORUM_WORLD.projection.canStep(from, to)).toBe(true)
  expect(FORUM_WORLD.projection.findPath(FORUM_WORLD.spawn, destination)).not.toBeNull()
  expect(setForumRoomSealed(roomId, true)).toBe(true)
  expect(forumSealedZoneIds().has(zoneId)).toBe(true)
  expect(FORUM_WORLD.projection.canStep(from, to, forumSealedZoneIds())).toBe(false)
  expect(FORUM_WORLD.projection.canStep(to, from, forumSealedZoneIds())).toBe(false)
  expect(FORUM_WORLD.projection.findPath(FORUM_WORLD.spawn, destination, forumSealedZoneIds())).toBeNull()
  expect(window.localStorage.getItem('spqr.game.forum-seals-v1')).toContain(roomId)
})

test('a sealed room remains walkable from within and reopens when unsealed', () => {
  const roomId = 'basilica'
  const zoneId = FORUM_WORLD.zoneIdByDesignId[roomId]
  const bounds = zoneId ? FORUM_WORLD.projection.zones[zoneId] : null

  expect(bounds).toBeTruthy()

  if (!zoneId || !bounds) {return}
  const localCenter = {
    x: Math.floor((bounds.x1 + bounds.x2) / 2),
    y: Math.floor((bounds.y1 + bounds.y2) / 2)
  }
  const center = FORUM_WORLD.projection.localToWorld(localCenter)
  const insideLocal = { x: localCenter.x + 1, y: localCenter.y }
  const inside = FORUM_WORLD.projection.localToWorld(insideLocal)

  expect(setForumRoomSealed(roomId, true)).toBe(true)
  expect(FORUM_WORLD.projection.canStep(localCenter, insideLocal, forumSealedZoneIds())).toBe(true)
  expect(FORUM_WORLD.projection.findPath(center, inside, forumSealedZoneIds())).not.toBeNull()
  expect(setForumRoomSealed(roomId, false)).toBe(true)
  expect(forumSealedZoneIds().has(zoneId)).toBe(false)
  expect(FORUM_WORLD.projection.findPath(FORUM_WORLD.spawn, center, forumSealedZoneIds())).not.toBeNull()
})

test('the Forum trunk room cannot be sealed', () => {
  const trunkRoomId = FORUM_WORLD.design.navigation.spawnRoom

  expect(canSealForumRoom(trunkRoomId)).toBe(false)
  expect(setForumRoomSealed(trunkRoomId, true)).toBe(false)
  expect($forumSealedRooms.get()).toEqual([])
})

test('sealing a room stops a route at its closed threshold', () => {
  const roomId = 'basilica'
  const zoneId = FORUM_WORLD.zoneIdByDesignId[roomId]
  const seam = FORUM_WORLD.projection.doorSeams.find(([a, b]) =>
    FORUM_WORLD.projection.zoneAt(a) === zoneId || FORUM_WORLD.projection.zoneAt(b) === zoneId
  )

  expect(seam).toBeTruthy()

  if (!seam || !zoneId) {return}
  const [a, b] = seam
  const aInside = FORUM_WORLD.projection.zoneAt(a) === zoneId
  const inside = FORUM_WORLD.projection.localToWorld(aInside ? a : b)
  const outside = FORUM_WORLD.projection.localToWorld(aInside ? b : a)
  $forumGameState.set({ position: outside, route: [], destination: null })

  expect(routeForumTo(inside)).toBe(true)
  expect($forumGameState.get().route).toHaveLength(1)
  expect(setForumRoomSealed(roomId, true)).toBe(true)
  advanceForumRoute()
  expect($forumGameState.get()).toEqual({ position: outside, route: [], destination: null })
})

test('a failed solo route clears the previous destination and restores current-room task context', () => {
  const previousTarget = forumDestinationPoint('curia')
  const sealedTarget = forumDestinationPoint('basilica')

  expect(previousTarget).not.toBeNull()
  expect(sealedTarget).not.toBeNull()

  if (!previousTarget || !sealedTarget) {return}
  expect(routeForumTo(previousTarget, 'curia')).toBe(true)
  const currentPosition = $forumGameState.get().position
  expect(setForumRoomSealed('basilica', true)).toBe(true)
  expect(routeForumTo(sealedTarget, 'basilica')).toBe(false)
  expect($forumGameState.get()).toEqual({ position: currentPosition, route: [], destination: null })
  expect($forumTaskRoom.get()).toBe('atrium')
})

test('restores the solo unit at a nearby tile when its saved tile is newly blocked', async () => {
  const blockedPosition = { x: -14, y: -6 }

  window.localStorage.setItem('spqr.game.forum-v2', JSON.stringify({
    position: blockedPosition,
    route: [],
    destination: null
  }))
  vi.resetModules()

  const restored = await import('./navigation')
  const state = restored.$forumGameState.get()
  const local = FORUM_WORLD.projection.worldToLocal(state.position)

  expect(state.position).not.toEqual(blockedPosition)
  expect(FORUM_WORLD.projection.zoneAt(local)).toBe(FORUM_WORLD.zoneIdByDesignId.atrium)
  expect(FORUM_WORLD.projection.isWalkable(local)).toBe(true)
})
