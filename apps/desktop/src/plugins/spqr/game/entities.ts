import { atom } from 'nanostores'

import { forumSealedZoneIds } from './doors'
import { $forumWorld, getForumWorld } from './model/forum-store'
import type { TilePoint } from './model/station'
import { $forumNavigationMessage, $forumTaskRoom } from './navigation'

export type ForumAgent = { slot: string; agentId: string }
export type ForumAgentJob = { slot: string; agent_id: string; task_id: string; created_at: number; state: string; forum_room_id?: string }
export type ForumEntity = ForumAgent & {
  id: string
  available: boolean
  position: TilePoint
  route: TilePoint[]
  destination: TilePoint | null
  taskId: string | null
  taskState: string | null
  /** Colosseum room the current task belongs to (game/duty.ts); null = the Harena. */
  taskRoomId?: string | null
}

type SavedEntities = { version: 1; entities: ForumEntity[]; activeEntityId: string | null }

const STORAGE_KEY = 'spqr.game.forum-entities-v1'
let world = getForumWorld()
let projection = world.projection

function entityId({ slot, agentId }: ForumAgent): string {
  return `${encodeURIComponent(slot)}:${encodeURIComponent(agentId)}`
}

export function forumEntityId(agent: ForumAgent): string {
  return entityId(agent)
}

function isPoint(value: unknown): value is TilePoint {
  return typeof value === 'object' && value !== null
    && Number.isInteger((value as TilePoint).x)
    && Number.isInteger((value as TilePoint).y)
}

function isOnFloor(point: TilePoint): boolean {
  return Boolean(projection.zoneAt(projection.worldToLocal(point)))
}

function isWalkable(point: TilePoint): boolean {
  return projection.isWalkable(projection.worldToLocal(point))
}

function isValidEntity(value: unknown): value is ForumEntity {
  if (typeof value !== 'object' || value === null) {return false}
  const entity = value as Partial<ForumEntity>

  if (typeof entity.slot !== 'string' || !entity.slot || typeof entity.agentId !== 'string' || !entity.agentId) {return false}

  if (entity.id !== entityId({ slot: entity.slot, agentId: entity.agentId })) {return false}

  if (!isPoint(entity.position) || !isOnFloor(entity.position) || !Array.isArray(entity.route)) {return false}

  if (entity.route.length > projection.cols * projection.rows) {return false}
  let previous = entity.position

  for (const point of entity.route) {
    if (!isPoint(point) || !projection.canStepGeometry(projection.worldToLocal(previous), projection.worldToLocal(point))) {return false}
    previous = point
  }

  if (entity.destination !== null && (!isPoint(entity.destination) || !isOnFloor(entity.destination))) {return false}

  if (entity.route.length && (entity.route.at(-1)?.x !== entity.destination?.x || entity.route.at(-1)?.y !== entity.destination?.y)) {return false}

  if (!entity.route.length && entity.destination && (entity.position.x !== entity.destination.x || entity.position.y !== entity.destination.y)) {return false}

  return (entity.available === undefined || typeof entity.available === 'boolean')
    && (entity.taskId === null || typeof entity.taskId === 'string')
    && (entity.taskState === null || typeof entity.taskState === 'string')
}

function loadSaved(): SavedEntities {
  if (typeof window === 'undefined') {return { version: 1, entities: [], activeEntityId: null }}

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)

    if (!raw) {return { version: 1, entities: [], activeEntityId: null }}
    const value: unknown = JSON.parse(raw)

    if (typeof value !== 'object' || value === null || (value as SavedEntities).version !== 1) {
      return { version: 1, entities: [], activeEntityId: null }
    }

    const saved = value as SavedEntities

    if (!Array.isArray(saved.entities) || saved.entities.some(entity => !isValidEntity(entity))) {
      return { version: 1, entities: [], activeEntityId: null }
    }

    const ids = new Set(saved.entities.map(entity => entity.id))
    const sealedZoneIds = forumSealedZoneIds()

    return {
      version: 1,
      entities: saved.entities.map(entity => {
        const position = isWalkable(entity.position) ? entity.position : projection.nearestWalkable(entity.position)

        if (!position) {return { ...entity, available: false, route: [], destination: null }}
        let previous = position
        const routeOpen = position.x === entity.position.x && position.y === entity.position.y && entity.route.every(point => {
          const canStep = projection.canStep(
            projection.worldToLocal(previous),
            projection.worldToLocal(point),
            sealedZoneIds
          )

          previous = point

          return canStep
        })

        const destinationWalkable = entity.destination === null || isWalkable(entity.destination)
        const routeMatchesDestination = entity.route.length === 0
          ? entity.destination === null || position.x === entity.destination.x && position.y === entity.destination.y
          : entity.route.at(-1)?.x === entity.destination?.x && entity.route.at(-1)?.y === entity.destination?.y

        return routeOpen && destinationWalkable && routeMatchesDestination
          ? { ...entity, available: false, position }
          : { ...entity, available: false, position, route: [], destination: null }
      }),
      activeEntityId: typeof saved.activeEntityId === 'string' && ids.has(saved.activeEntityId) ? saved.activeEntityId : null
    }
  } catch {
    return { version: 1, entities: [], activeEntityId: null }
  }
}

const initial = loadSaved()
export const $forumEntities = atom<ForumEntity[]>(initial.entities)
export const $forumActiveEntityId = atom<string | null>(initial.activeEntityId)

function persist() {
  if (typeof window === 'undefined') {return}

  try {
    const saved: SavedEntities = { version: 1, entities: $forumEntities.get(), activeEntityId: $forumActiveEntityId.get() }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
  } catch {
    // Game entities remain available for this session if local storage is unavailable.
  }
}

$forumEntities.listen(persist)
$forumActiveEntityId.listen(persist)

$forumWorld.listen(nextWorld => {
  world = nextWorld
  projection = nextWorld.projection

  const entities = $forumEntities.get()
  const occupied = new Set(entities.filter(entity => entity.available).map(entity => `${entity.position.x},${entity.position.y}`))
  const updated = entities.map(entity => {
    occupied.delete(`${entity.position.x},${entity.position.y}`)
    const currentLocal = projection.worldToLocal(entity.position)
    const position = projection.zoneAt(currentLocal)
      ? projection.isWalkable(currentLocal) ? entity.position : projection.nearestWalkable(entity.position, occupied)
      : projection.nearestWalkable(world.spawn, occupied)

    if (!position) {return { ...entity, route: [], destination: null }}
    if (entity.available) {occupied.add(`${position.x},${position.y}`)}
    let previous = position
    const routeOpen = position.x === entity.position.x && position.y === entity.position.y && entity.route.every(point => {
      const canStep = projection.canStep(
        projection.worldToLocal(previous),
        projection.worldToLocal(point),
        forumSealedZoneIds()
      )

      previous = point

      return canStep
    })
    const destinationOpen = entity.destination === null || isWalkable(entity.destination)
    const routeMatchesDestination = entity.route.length === 0
      ? entity.destination === null || position.x === entity.destination.x && position.y === entity.destination.y
      : entity.route.at(-1)?.x === entity.destination?.x && entity.route.at(-1)?.y === entity.destination?.y

    return routeOpen && destinationOpen && routeMatchesDestination
      ? { ...entity, position }
      : { ...entity, position, route: [], destination: null }
  })

  if (updated.some((entity, index) => entity !== entities[index])) {$forumEntities.set(updated)}
})

function freeSpawn(entities: ForumEntity[]): TilePoint | null {
  const spawnZone = projection.zoneAt(projection.worldToLocal(world.spawn))
  const bounds = spawnZone ? projection.zones[spawnZone] : null
  const occupied = new Set(entities.map(entity => `${entity.position.x},${entity.position.y}`))
  const points: TilePoint[] = []

  if (bounds) {
    for (let y = bounds.y1; y <= bounds.y2; y++) {
      for (let x = bounds.x1; x <= bounds.x2; x++) {points.push(projection.localToWorld({ x, y }))}
    }
  }

  points.sort((a, b) => Math.abs(a.x - world.spawn.x) + Math.abs(a.y - world.spawn.y)
    - Math.abs(b.x - world.spawn.x) - Math.abs(b.y - world.spawn.y))

  return points.find(point => isWalkable(point) && !occupied.has(`${point.x},${point.y}`)) ?? null
}

export function syncForumAgentRoster(agents: ForumAgent[]): void {
  const current = $forumEntities.get()
  const agentIds = new Set(agents.map(entityId))
  let next = current.map(entity => ({ ...entity, available: agentIds.has(entity.id) }))
  const byId = new Map(next.map(entity => [entity.id, entity]))

  for (const agent of agents) {
    const id = entityId(agent)

    if (byId.has(id)) {continue}
    const position = freeSpawn(next)

    if (!position) {continue}

    const entity: ForumEntity = {
      ...agent,
      id,
      available: true,
      position,
      route: [],
      destination: null,
      taskId: null,
      taskState: null
    }

    next = [...next, entity]
    byId.set(id, entity)
  }

  if (next !== current) {$forumEntities.set(next)}

  const activeId = $forumActiveEntityId.get()

  if (!next.some(entity => entity.id === activeId && entity.available)) {
    $forumActiveEntityId.set(next.find(entity => entity.available)?.id ?? null)
  }
}

export function syncForumAgentJobs(jobs: ForumAgentJob[], roomOf: (job: ForumAgentJob) => string | null = job => job.forum_room_id ?? null): void {
  const newestByAgent = new Map<string, ForumAgentJob>()

  for (const job of jobs) {
    const id = entityId({ slot: job.slot, agentId: job.agent_id })
    const previous = newestByAgent.get(id)

    if (!previous || job.created_at > previous.created_at) {newestByAgent.set(id, job)}
  }

  $forumEntities.set($forumEntities.get().map(entity => {
    const latest = newestByAgent.get(entity.id)

    return { ...entity, taskId: latest?.task_id ?? null, taskState: latest?.state ?? null, taskRoomId: latest ? roomOf(latest) : null }
  }))
}

export function selectForumEntity(id: string | null): void {
  if (id && !$forumEntities.get().some(entity => entity.id === id && entity.available)) {return}
  $forumActiveEntityId.set(id)
}

/** The last duty each unit was sent on, shared by every open view of the Colosseum. */
export const forumDutyKeys = new Map<string, string>()

export function resetForumEntities(): void {
  forumDutyKeys.clear()
  $forumEntities.set([])
  $forumActiveEntityId.set(null)
}

export function activeForumEntity(): ForumEntity | null {
  const id = $forumActiveEntityId.get()

  return $forumEntities.get().find(entity => entity.id === id && entity.available) ?? null
}

function updateEntity(id: string, update: (entity: ForumEntity) => ForumEntity): void {
  $forumEntities.set($forumEntities.get().map(entity => entity.id === id ? update(entity) : entity))
}

function routeAvoidingOccupants(entity: ForumEntity, goal: TilePoint): TilePoint[] | null {
  const sealedZoneIds = forumSealedZoneIds()
  const occupied = new Set($forumEntities.get()
    .filter(other => other.available && other.id !== entity.id)
    .map(other => `${projection.worldToLocal(other.position).x},${projection.worldToLocal(other.position).y}`))

  const start = projection.worldToLocal(entity.position)
  const target = projection.worldToLocal(goal)

  if (!projection.isWalkable(target) || occupied.has(`${target.x},${target.y}`)) {return null}
  const key = (point: TilePoint) => `${point.x},${point.y}`
  const previous = new Map<string, TilePoint | null>([[key(start), null]])
  const queue = [start]
  const steps = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]

  for (let cursor = 0; cursor < queue.length; cursor++) {
    const here = queue[cursor]

    if (!here) {continue}

    if (here.x === target.x && here.y === target.y) {break}

    for (const step of steps) {
      const next = { x: here.x + step.x, y: here.y + step.y }

      if (previous.has(key(next)) || occupied.has(key(next)) || !projection.canStep(here, next, sealedZoneIds)) {continue}
      previous.set(key(next), here)
      queue.push(next)
    }
  }

  if (!previous.has(key(target))) {return null}
  const route: TilePoint[] = []
  let point: TilePoint | null | undefined = target

  while (point) {
    route.push(projection.localToWorld(point))
    point = previous.get(key(point))
  }

  return route.reverse()
}

export function routeForumEntityTo(id: string, point: TilePoint): boolean {
  const entity = $forumEntities.get().find(item => item.id === id)

  if (!entity?.available) {return false}
  const targetZone = projection.zoneAt(projection.worldToLocal(point))

  const occupied = new Set($forumEntities.get().filter(item => item.available && item.id !== id)
    .map(item => `${item.position.x},${item.position.y}`))

  const zoneBounds = targetZone ? projection.zones[targetZone] : null

  const candidates: TilePoint[] = zoneBounds
    ? Array.from({ length: (zoneBounds.x2 - zoneBounds.x1 + 1) * (zoneBounds.y2 - zoneBounds.y1 + 1) }, (_, index) => {
      const width = zoneBounds.x2 - zoneBounds.x1 + 1

      return projection.localToWorld({ x: zoneBounds.x1 + index % width, y: zoneBounds.y1 + Math.floor(index / width) })
    }).filter(candidate => isWalkable(candidate) && !occupied.has(`${candidate.x},${candidate.y}`))
    : []

  candidates.sort((a, b) => Math.abs(a.x - point.x) + Math.abs(a.y - point.y) - Math.abs(b.x - point.x) - Math.abs(b.y - point.y))
  let destination = point
  let route = routeAvoidingOccupants(entity, destination)

  if (!route) {
    for (const candidate of candidates) {
      route = routeAvoidingOccupants(entity, candidate)

      if (route) {
        destination = candidate

        break
      }
    }
  }

  if (!route) {
    updateEntity(id, current => ({ ...current, route: [], destination: null }))

    return false
  }
  updateEntity(id, current => ({ ...current, route: route.slice(1), destination: route.at(-1) ?? destination }))

  return true
}

export function advanceForumEntity(id: string): void {
  const entity = $forumEntities.get().find(item => item.id === id)
  const [next, ...route] = entity?.route ?? []

  if (!entity?.available || !next) {return}

  const sealedZoneIds = forumSealedZoneIds()

  if (!projection.canStep(projection.worldToLocal(entity.position), projection.worldToLocal(next), sealedZoneIds)) {
    if (entity.destination && routeForumEntityTo(id, entity.destination)) {
      $forumNavigationMessage.set(null)

      return
    }
    updateEntity(id, current => ({ ...current, route: [], destination: null }))
    $forumTaskRoom.set(forumRoomIdAt(entity.position))
    $forumNavigationMessage.set('The current route is blocked. A room may be sealed or an obstacle may be in the way.')

    return
  }

  const occupied = $forumEntities.get().some(other => other.id !== id && other.available
    && other.position.x === next.x && other.position.y === next.y)

  if (occupied) {
    if (entity.destination && routeForumEntityTo(id, entity.destination)) {return}
    updateEntity(id, current => ({ ...current, route: [], destination: null }))

    return
  }

  updateEntity(id, current => ({ ...current, position: next, route, destination: route.length ? current.destination : null }))
}

export function moveForumEntity(id: string, step: TilePoint): boolean {
  const entity = $forumEntities.get().find(item => item.id === id)

  if (!entity?.available) {return false}
  const local = projection.worldToLocal(entity.position)
  const next = { x: local.x + step.x, y: local.y + step.y }

  const occupied = $forumEntities.get().some(other => other.id !== id && other.available
    && other.position.x === projection.localToWorld(next).x && other.position.y === projection.localToWorld(next).y)

  if (occupied || !projection.canStep(local, next, forumSealedZoneIds())) {return false}
  updateEntity(id, current => ({ ...current, position: projection.localToWorld(next), route: [], destination: null }))

  return true
}

export function setForumEntityTask(id: string, taskId: string | null, taskState: string | null): void {
  updateEntity(id, current => ({ ...current, taskId, taskState }))
}

export function forumEntityDestination(roomId: string): TilePoint | null {
  const zoneId = world.zoneIdByDesignId[roomId]
  if (!zoneId || world.presentationByZone[zoneId]?.kind === 'corridor') {return null}
  const bounds = zoneId ? projection.zones[zoneId] : null

  if (!bounds) {return null}
  const local = { x: Math.floor((bounds.x1 + bounds.x2) / 2), y: Math.floor((bounds.y1 + bounds.y2) / 2) }

  return projection.localToWorld(local)
}

export function forumRoomIdAt(point: TilePoint): string | null {
  const zoneId = projection.zoneAt(projection.worldToLocal(point))

  return Object.entries(world.zoneIdByDesignId).find(([, id]) => id === zoneId)?.[0] ?? null
}
