// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  $forumActiveEntityId,
  $forumEntities,
  advanceForumEntity,
  forumEntityDestination,
  moveForumEntity,
  resetForumEntities,
  routeForumEntityTo,
  selectForumEntity,
  syncForumAgentRoster
} from './entities'
import { $forumSealedRooms, setForumRoomSealed } from './doors'
import { FORUM_WORLD } from './model/forum'
import { $forumNavigationMessage, $forumTaskRoom, resetForumGame } from './navigation'

beforeEach(() => {
  window.localStorage.clear()
  resetForumEntities()
})

afterEach(() => {
  resetForumEntities()
  resetForumGame()
  $forumSealedRooms.set([])
})

test('each enabled bridge bot gets a separate walkable Forum unit with a stable identity', () => {
  syncForumAgentRoster([
    { slot: 'caesar', agentId: 'codex' },
    { slot: 'caesar', agentId: 'claude' },
    { slot: 'iggy', agentId: 'codex' }
  ])

  const entities = $forumEntities.get()

  expect(entities).toHaveLength(3)
  expect(new Set(entities.map(entity => entity.id)).size).toBe(3)
  expect(new Set(entities.map(entity => `${entity.position.x},${entity.position.y}`)).size).toBe(3)
  expect(entities.every(entity => FORUM_WORLD.projection.zoneAt(FORUM_WORLD.projection.worldToLocal(entity.position)))).toBe(true)
  expect($forumActiveEntityId.get()).toBe(entities[0]?.id)
  expect(window.localStorage.getItem('spqr.game.forum-entities-v1')).not.toBeNull()
})

test('disabled bots keep saved progress but leave the playable roster', () => {
  syncForumAgentRoster([
    { slot: 'caesar', agentId: 'codex' },
    { slot: 'caesar', agentId: 'claude' }
  ])
  const [codex, claude] = $forumEntities.get()

  expect(codex).toBeTruthy()
  expect(claude).toBeTruthy()

  if (!codex || !claude) {return}

  selectForumEntity(codex.id)
  syncForumAgentRoster([{ slot: 'caesar', agentId: 'claude' }])

  expect($forumEntities.get().find(entity => entity.id === codex.id)).toMatchObject({
    available: false,
    position: codex.position
  })
  expect($forumEntities.get().find(entity => entity.id === claude.id)?.available).toBe(true)
  expect($forumActiveEntityId.get()).toBe(claude.id)
  selectForumEntity(codex.id)
  expect($forumActiveEntityId.get()).toBe(claude.id)
})

test('a bot position and in-progress route restore from saved game state', async () => {
  syncForumAgentRoster([{ slot: 'caesar', agentId: 'codex' }])
  const entity = $forumEntities.get()[0]
  const destination = forumEntityDestination('basilica')

  expect(entity).toBeTruthy()
  expect(destination).not.toBeNull()

  if (!entity || !destination) {return}

  expect(routeForumEntityTo(entity.id, destination)).toBe(true)
  advanceForumEntity(entity.id)
  const saved = $forumEntities.get()[0]

  expect(saved?.position).not.toEqual(entity.position)
  expect(saved?.route.length).toBeGreaterThan(0)
  vi.resetModules()

  const restored = await import('./entities')

  expect(restored.$forumEntities.get()[0]).toMatchObject({
    ...saved,
    available: false
  })
  expect(restored.$forumActiveEntityId.get()).toBe(entity.id)
  restored.syncForumAgentRoster([{ slot: 'caesar', agentId: 'codex' }])
  expect(restored.$forumEntities.get()[0]).toEqual(saved)
})

test('room routes and keyboard movement update only the selected bot', () => {
  syncForumAgentRoster([{ slot: 'caesar', agentId: 'codex' }, { slot: 'caesar', agentId: 'claude' }])
  const [selected, other] = $forumEntities.get()
  const destination = forumEntityDestination('basilica')

  expect(selected).toBeTruthy()
  expect(other).toBeTruthy()
  expect(destination).not.toBeNull()

  if (!selected || !other || !destination) {return}

  selectForumEntity(selected.id)
  expect(routeForumEntityTo(selected.id, destination)).toBe(true)
  expect($forumEntities.get().find(entity => entity.id === selected.id)?.route.length).toBeGreaterThan(0)
  const otherPosition = $forumEntities.get().find(entity => entity.id === other.id)?.position
  advanceForumEntity(selected.id)
  expect($forumEntities.get().find(entity => entity.id === other.id)?.position).toEqual(otherPosition)
  const beforeManualMove = $forumEntities.get().find(entity => entity.id === selected.id)?.position
  const local = beforeManualMove ? FORUM_WORLD.projection.worldToLocal(beforeManualMove) : null
  const steps = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]

  const step = local && steps.find(candidate => {
    const next = FORUM_WORLD.projection.localToWorld({ x: local.x + candidate.x, y: local.y + candidate.y })

    return FORUM_WORLD.projection.canStep(local, { x: local.x + candidate.x, y: local.y + candidate.y })
      && next.x !== otherPosition?.x && next.y !== otherPosition?.y
  })

  expect(step).toBeTruthy()

  if (!step) {return}
  expect(moveForumEntity(selected.id, step)).toBe(true)
  expect($forumEntities.get().find(entity => entity.id === selected.id)?.position).not.toEqual(beforeManualMove)
  expect($forumEntities.get().find(entity => entity.id === other.id)?.position).toEqual(otherPosition)
})

test('a room seal blocks agent routing through its doorway', () => {
  syncForumAgentRoster([{ slot: 'caesar', agentId: 'codex' }])
  const entity = $forumEntities.get()[0]
  const target = forumEntityDestination('basilica')
  const otherTarget = forumEntityDestination('curia')

  expect(entity).toBeTruthy()
  expect(target).not.toBeNull()
  expect(otherTarget).not.toBeNull()

  if (!entity || !target || !otherTarget) {return}
  expect(routeForumEntityTo(entity.id, otherTarget)).toBe(true)
  expect(setForumRoomSealed('basilica', true)).toBe(true)
  expect(routeForumEntityTo(entity.id, target)).toBe(false)
  expect($forumEntities.get().find(item => item.id === entity.id)).toMatchObject({ route: [], destination: null })
  expect(setForumRoomSealed('basilica', false)).toBe(true)
  expect(routeForumEntityTo(entity.id, target)).toBe(true)
})

test('sealing a room during agent travel reroutes or stops before the closed seam', () => {
  syncForumAgentRoster([{ slot: 'caesar', agentId: 'codex' }])
  const entity = $forumEntities.get()[0]
  const zoneId = FORUM_WORLD.zoneIdByDesignId.basilica
  const seam = FORUM_WORLD.projection.doorSeams.find(([a, b]) =>
    FORUM_WORLD.projection.zoneAt(a) === zoneId || FORUM_WORLD.projection.zoneAt(b) === zoneId
  )

  expect(entity).toBeTruthy()
  expect(seam).toBeTruthy()

  if (!entity || !seam || !zoneId) {return}
  const [a, b] = seam
  const aInside = FORUM_WORLD.projection.zoneAt(a) === zoneId
  const outside = FORUM_WORLD.projection.localToWorld(aInside ? b : a)
  const inside = FORUM_WORLD.projection.localToWorld(aInside ? a : b)
  $forumEntities.set($forumEntities.get().map(item => item.id === entity.id
    ? { ...item, position: outside, route: [inside], destination: inside }
    : item))
  expect(setForumRoomSealed('basilica', true)).toBe(true)
  advanceForumEntity(entity.id)

  const stopped = $forumEntities.get().find(item => item.id === entity.id)

  expect(stopped?.position).toEqual(outside)
  expect(stopped).toMatchObject({ route: [], destination: null })
  expect($forumTaskRoom.get()).not.toBe('basilica')
  expect($forumNavigationMessage.get()).toMatch(/route is blocked/i)
})

test('restores a bot roster when a saved position is newly blocked by a prop', async () => {
  syncForumAgentRoster([{ slot: 'caesar', agentId: 'codex' }])
  const entity = $forumEntities.get()[0]

  expect(entity).toBeTruthy()

  if (!entity) {return}
  const blockedPosition = { x: -4, y: -2 }
  window.localStorage.setItem('spqr.game.forum-entities-v1', JSON.stringify({
    version: 1,
    entities: [{ ...entity, position: blockedPosition, route: [], destination: null }],
    activeEntityId: entity.id
  }))
  vi.resetModules()

  const restored = await import('./entities')
  const saved = restored.$forumEntities.get()[0]

  expect(saved?.id).toBe(entity.id)
  expect(saved?.position).not.toEqual(blockedPosition)
  expect(saved?.route).toEqual([])
  expect(saved?.destination).toBeNull()
  expect(FORUM_WORLD.projection.isWalkable(FORUM_WORLD.projection.worldToLocal(saved?.position ?? blockedPosition))).toBe(true)
})
