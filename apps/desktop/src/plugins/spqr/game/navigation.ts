import { atom } from 'nanostores'

import { forumSealedZoneIds } from './doors'
import { $forumEntities } from './entities'
import { $forumWorld, getForumWorld } from './model/forum-store'
import type { TilePoint } from './model/station'

export type ForumNavigationRequest = { destinationId: string } | { point: TilePoint }
export interface ForumGameState {
  position: TilePoint
  route: TilePoint[]
  destination: TilePoint | null
}

/** Shared between the SPQR left pane and the main viewer's separate React root. */
export const $forumNavigationRequest = atom<ForumNavigationRequest | null>(null)
export const $forumNavigationMessage = atom<string | null>(null)
export const $forumCurrentRoom = atom<string | null>(null)
export const $forumSelectedDestination = atom<string | null>(null)
/** Room context selected for task dispatch, retained as the unit travels there. */
export const $forumTaskRoom = atom<string | null>(null)

let world = getForumWorld()
const STORAGE_KEY = 'spqr.game.forum-v2'

function isTilePoint(value: unknown): value is TilePoint {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const point = value as Partial<TilePoint>

  return Number.isInteger(point.x) && Number.isInteger(point.y)
}

function isOnFloor(point: TilePoint): boolean {
  return Boolean(world.projection.zoneAt(world.projection.worldToLocal(point)))
}

function isWalkable(point: TilePoint): boolean {
  return world.projection.isWalkable(world.projection.worldToLocal(point))
}

function defaultState(): ForumGameState {
  return { position: world.spawn, route: [], destination: null }
}

function loadGameState(): ForumGameState {
  if (typeof window === 'undefined') {
    return defaultState()
  }

  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)

    if (!saved) {
      return defaultState()
    }

    const value: unknown = JSON.parse(saved)

    if (typeof value !== 'object' || value === null) {
      return defaultState()
    }

    const candidate = value as Partial<ForumGameState>

    if (!isTilePoint(candidate.position) || !isOnFloor(candidate.position)) {
      return defaultState()
    }

    const position = isWalkable(candidate.position)
      ? candidate.position
      : world.projection.nearestWalkable(candidate.position)

    if (!position) {return defaultState()}

    const route = Array.isArray(candidate.route) ? candidate.route : []

    if (route.length > world.projection.cols * world.projection.rows) {
      return defaultState()
    }

    let previous = candidate.position
    let routeValid = true

    for (const point of route) {
      if (!isTilePoint(point) || !world.projection.canStep(
        world.projection.worldToLocal(previous),
        world.projection.worldToLocal(point),
        forumSealedZoneIds()
      )) {
        routeValid = false
        break
      }

      previous = point
    }

    const destination = candidate.destination === null || isTilePoint(candidate.destination)
      ? candidate.destination
      : null

    const destinationIsWalkable = destination && isWalkable(destination)
    const routeIsValid = routeValid
      && (!route.length || destination && route.at(-1)?.x === destination.x && route.at(-1)?.y === destination.y)
      && (!destination || destinationIsWalkable)
      && (route.length > 0 || !destination || position.x === destination.x && position.y === destination.y)
      && (position.x === candidate.position.x && position.y === candidate.position.y)

    return routeIsValid
      ? { position, route, destination }
      : { position, route: [], destination: null }
  } catch {
    return defaultState()
  }
}

export const $forumGameState = atom<ForumGameState>(loadGameState())

$forumWorld.listen(nextWorld => {
  world = nextWorld
  const current = $forumGameState.get()
  const currentLocal = world.projection.worldToLocal(current.position)
  const occupied = new Set($forumEntities.get().filter(entity => entity.available)
    .map(entity => `${entity.position.x},${entity.position.y}`))
  const position = world.projection.zoneAt(currentLocal)
    ? world.projection.isWalkable(currentLocal) && !occupied.has(`${current.position.x},${current.position.y}`)
      ? current.position : world.projection.nearestWalkable(current.position, occupied)
    : world.projection.nearestWalkable(world.spawn, occupied)

  if (!position) {return}
  let previous = position
  const routeOpen = position.x === current.position.x && position.y === current.position.y
    && current.route.every(point => {
      const canStep = world.projection.canStep(
        world.projection.worldToLocal(previous),
        world.projection.worldToLocal(point),
        forumSealedZoneIds()
      )

      previous = point

      return canStep
    })
  const destinationOpen = current.destination === null
    || world.projection.isWalkable(world.projection.worldToLocal(current.destination))
  const routeMatchesDestination = current.route.length === 0
    ? current.destination === null || position.x === current.destination.x && position.y === current.destination.y
    : current.route.at(-1)?.x === current.destination?.x && current.route.at(-1)?.y === current.destination?.y

  const next = routeOpen && destinationOpen && routeMatchesDestination
    ? { ...current, position }
    : { position, route: [], destination: null }

  if (position.x !== current.position.x || position.y !== current.position.y) {
    $forumTaskRoom.set(currentRoomFor(position))
  }

  if (!routeOpen || !destinationOpen || !routeMatchesDestination) {
    $forumSelectedDestination.set(null)
    $forumTaskRoom.set(currentRoomFor(position))
  }

  if (next.position !== current.position || next.route !== current.route || next.destination !== current.destination) {
    $forumGameState.set(next)
  }
})

function saveGameState(state: ForumGameState) {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // The game remains usable when browser storage is unavailable or full.
  }
}

function currentRoomFor(position: TilePoint): string | null {
  const zone = world.projection.zoneAt(world.projection.worldToLocal(position))

  return Object.entries(world.zoneIdByDesignId).find(([, zoneId]) => zoneId === zone)?.[0] ?? null
}

$forumGameState.listen(state => {
  $forumCurrentRoom.set(currentRoomFor(state.position))
  saveGameState(state)
})

$forumCurrentRoom.set(currentRoomFor($forumGameState.get().position))

export function navigateToForumRoom(destinationId: string) {
  $forumNavigationMessage.set(null)
  $forumNavigationRequest.set({ destinationId })
}

export function navigateToForumPoint(point: TilePoint) {
  $forumNavigationMessage.set(null)
  $forumNavigationRequest.set({ point })
}

export function routeForumTo(point: TilePoint, destinationId: string | null = null): boolean {
  const state = $forumGameState.get()
  const route = world.projection.findPath(state.position, point, forumSealedZoneIds())

  if (!route) {
    $forumGameState.set({ position: state.position, route: [], destination: null })
    $forumSelectedDestination.set(null)
    $forumTaskRoom.set(currentRoomFor(state.position))
    $forumNavigationMessage.set('No open route to that location. It may be blocked or its room may be sealed.')

    return false
  }

  $forumNavigationMessage.set(null)
  $forumGameState.set({ position: state.position, route: route.slice(1), destination: point })
  $forumSelectedDestination.set(route.length > 1 ? destinationId : null)

  return true
}

export function advanceForumRoute(): void {
  const state = $forumGameState.get()
  const [next, ...remaining] = state.route

  if (!next) {
    return
  }

  const sealedZoneIds = forumSealedZoneIds()
  const canStep = world.projection.canStep(
    world.projection.worldToLocal(state.position),
    world.projection.worldToLocal(next),
    sealedZoneIds
  )

  if (!canStep) {
    const replacement = state.destination
      ? world.projection.findPath(state.position, state.destination, sealedZoneIds)
      : null

    if (replacement?.length) {
      $forumGameState.set({ ...state, route: replacement.slice(1) })

      return
    }

    $forumGameState.set({ position: state.position, route: [], destination: null })
    $forumSelectedDestination.set(null)
    $forumTaskRoom.set(currentRoomFor(state.position))
    $forumNavigationMessage.set('The current route is blocked. A room may be sealed or an obstacle may be in the way.')

    return
  }

  $forumGameState.set({ ...state, position: next, route: remaining })

  if (remaining.length === 0) {
    $forumSelectedDestination.set(null)
  }
}

export function moveForumOneTile(step: TilePoint): boolean {
  const state = $forumGameState.get()
  const local = world.projection.worldToLocal(state.position)
  const nextLocal = { x: local.x + step.x, y: local.y + step.y }

  if (!world.projection.canStep(local, nextLocal, forumSealedZoneIds())) {
    return false
  }

  $forumGameState.set({ position: world.projection.localToWorld(nextLocal), route: [], destination: null })
  $forumNavigationRequest.set(null)
  $forumSelectedDestination.set(null)
  $forumNavigationMessage.set(null)
  $forumTaskRoom.set(currentRoomFor(world.projection.localToWorld(nextLocal)))

  return true
}

export function cancelForumRoute(): void {
  const state = $forumGameState.get()

  if (state.route.length || state.destination) {
    $forumGameState.set({ ...state, route: [], destination: null })
  }

  $forumNavigationRequest.set(null)
  $forumSelectedDestination.set(null)
  $forumNavigationMessage.set(null)
  $forumTaskRoom.set(currentRoomFor(state.position))
}

export function resetForumGame(): void {
  $forumGameState.set(defaultState())
  $forumNavigationRequest.set(null)
  $forumNavigationMessage.set(null)
  $forumSelectedDestination.set(null)
  $forumTaskRoom.set(null)
}

export function forumDestinationPoint(destinationId: string): TilePoint | null {
  const zoneId = world.zoneIdByDesignId[destinationId]
  if (!zoneId || world.presentationByZone[zoneId]?.kind === 'corridor') {return null}
  const bounds = zoneId ? world.projection.zones[zoneId] : null

  if (!bounds) {
    return null
  }

  const local = { x: Math.floor((bounds.x1 + bounds.x2) / 2), y: Math.floor((bounds.y1 + bounds.y2) / 2) }

  return world.projection.localToWorld(local)
}
