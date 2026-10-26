import rawLevel from '../design/forum-level-v2.json'
import type { StationDocument, StationRoom, TilePoint } from './station'
import { projectStation } from './station'

type DesignRoom = {
  id: string
  name: string
  rect: [number, number, number, number]
  role: string
  floorPalette: string[]
  wallPalette: string[]
  landmarks: string[]
}

type DesignCorridor = {
  id: string
  rect: [number, number, number, number]
  connects: string[]
}

type DesignProp = {
  id: string
  type: string
  rect: [number, number, number, number]
  blocksMovement: boolean
}

export type ForumDesign = {
  id: string
  name: string
  version: number
  tileSizePx: number
  rooms: DesignRoom[]
  corridors: DesignCorridor[]
  props: DesignProp[]
  connections: string[][]
  navigation: {
    spawnRoom: string
    primaryLandmark: string
    approachRoutes: string[][]
    minimumClearCorridorTiles: number
    minimumClearDoorLandingTiles: number
    decorationsBlockMovement: boolean
  }
}

export type ForumZonePresentation = Pick<DesignRoom, 'role' | 'floorPalette' | 'wallPalette' | 'landmarks'> & {
  name: string
  kind: StationRoom['kind']
  rect: [number, number, number, number]
}

export type ForumWorld = {
  design: ForumDesign
  station: StationDocument
  zoneIdByDesignId: Record<string, string>
  presentationByZone: Record<string, ForumZonePresentation>
  spawn: TilePoint
  projection: ReturnType<typeof projectStation>
}

const design = rawLevel as unknown as ForumDesign

/** Stable menu destinations sourced from the level design, not presentation code. */
export const FORUM_DESTINATIONS = design.rooms.map(({ id, name, role }) => ({ id, name, role }))
export const FORUM_LOCATION_NAMES = Object.fromEntries([
  ...design.rooms.map(({ id, name }) => [id, name] as const),
  ...design.corridors.map(({ id }) => [id, id.replaceAll('-', ' ')] as const)
])

function stationRect([x, y, width, height]: DesignRoom['rect']) {
  return { x1: x, y1: y, x2: x + width - 1, y2: y + height - 1 }
}

function stationRoom(id: string, kind: StationRoom['kind'], name: string, rect: DesignRoom['rect']): StationRoom {
  return {
    id,
    kind,
    name,
    rects: [stationRect(rect)],
    floorStyle: 'hull',
    floorMat: null,
    wallStyle: null,
    wallMat: null,
    hullStyle: null,
    hullMat: null,
    tier: 0,
    floorPaint: {}
  }
}

function connectionKey(a: string, b: string): string {
  return [a, b].sort().join('::')
}

function assertAuthoredRoutes(level: ForumDesign): void {
  const { minimumClearCorridorTiles, minimumClearDoorLandingTiles } = level.navigation

  if (![minimumClearCorridorTiles, minimumClearDoorLandingTiles].every(value => Number.isInteger(value) && value > 0)) {
    throw new Error('Forum navigation clearances must be positive whole tiles')
  }

  for (const corridor of level.corridors) {
    const [, , width, height] = corridor.rect

    if (Math.min(width, height) < minimumClearCorridorTiles) {
      throw new Error(`Forum corridor is narrower than ${minimumClearCorridorTiles} tiles: ${corridor.id}`)
    }
  }

  const knownIds = new Set([...level.rooms.map(room => room.id), ...level.corridors.map(corridor => corridor.id)])
  const declared = new Set(level.connections.map(([from, to]) => connectionKey(from ?? '', to ?? '')))

  for (const [from, to] of level.connections) {
    if (!from || !to || !knownIds.has(from) || !knownIds.has(to)) {
      throw new Error(`Forum connection references unknown zone: ${from} -> ${to}`)
    }
  }

  for (const route of level.navigation.approachRoutes) {
    if (!route.length || route[route.length - 1] !== level.navigation.spawnRoom) {
      throw new Error('Forum approach routes must end at the spawn room')
    }

    for (let index = 0; index < route.length; index++) {
      const id = route[index]

      if (!id || !knownIds.has(id)) {
        throw new Error(`Forum approach route references unknown zone: ${id ?? ''}`)
      }

      const next = route[index + 1]

      if (next && !declared.has(connectionKey(id, next))) {
        throw new Error(`Forum approach route uses an undeclared connection: ${id} -> ${next}`)
      }
    }
  }
}

/** Convert the SPQR design layout to the documented v2 StarNet station save shape. */
export function createForumWorld(createdAt: number, level: ForumDesign = design, savedStation?: StationDocument): ForumWorld {
  if (!Number.isFinite(createdAt) || createdAt < 0) {
    throw new Error('createdAt must be a non-negative number')
  }

  if (level.version !== 2) {
    throw new Error('Forum design version must be 2')
  }

  if (level.tileSizePx !== 12) {
    throw new Error('Forum design tile size must match the 12px station tile contract')
  }

  assertAuthoredRoutes(level)

  const zoneIdByDesignId: Record<string, string> = {}
  const rooms: Record<string, StationRoom> = {}
  const order: string[] = []
  const presentationByZone: Record<string, ForumZonePresentation> = {}
  let nextId = 1

  for (const room of level.rooms) {
    const id = `r${nextId++}`
    zoneIdByDesignId[room.id] = id
    rooms[id] = stationRoom(id, 'hab', room.name, room.rect)
    presentationByZone[id] = {
      name: room.name,
      role: room.role,
      kind: 'hab',
      rect: room.rect,
      floorPalette: room.floorPalette,
      wallPalette: room.wallPalette,
      landmarks: room.landmarks
    }
    order.push(id)
  }

  for (const corridor of level.corridors) {
    const id = `r${nextId++}`
    zoneIdByDesignId[corridor.id] = id
    rooms[id] = stationRoom(id, 'corridor', corridor.id, corridor.rect)
    presentationByZone[id] = {
      name: corridor.id,
      role: 'connecting passage',
      kind: 'corridor',
      rect: corridor.rect,
      floorPalette: ['#82745b'],
      wallPalette: ['#514638'],
      landmarks: []
    }
    order.push(id)
  }

  const spawnRoomId = zoneIdByDesignId[level.navigation.spawnRoom]

  if (!spawnRoomId || !rooms[spawnRoomId]) {throw new Error(`Missing spawn room: ${level.navigation.spawnRoom}`)}

  const authoredStation: StationDocument = {
    schema: 'starnet.station',
    version: 2,
    _nid: nextId,
    meta: {
      name: level.name,
      createdAt,
      tier: 0,
      spawnRoomId,
      trunkRoomId: spawnRoomId
    },
    rooms,
    order,
    props: level.props.map(({ id, type, rect: [x, y, width, height], blocksMovement }) => ({
      id,
      type,
      x,
      y,
      width,
      height,
      blocksMovement
    })),
    belts: {},
    edges: []
  }

  const station = savedStation ? structuredClone(savedStation) : authoredStation

  if (station.schema !== 'starnet.station' || station.version !== 2
    || station.order.length !== order.length || station.meta.spawnRoomId !== spawnRoomId) {
    throw new Error('Saved Forum station does not match the current level schema')
  }

  for (let index = 0; index < order.length; index++) {
    const id = order[index]
    const savedId = station.order[index]

    if (!id || savedId !== id || !station.rooms[savedId]) {throw new Error('Saved Forum station room order does not match the authored level')}
  }

  for (const [designId, zoneId] of Object.entries(zoneIdByDesignId)) {
    const room = station.rooms[zoneId]
    const presentation = presentationByZone[zoneId]

    if (!room || !presentation || !room.rects[0]) {throw new Error(`Saved Forum station is missing room geometry: ${designId}`)}
    presentation.rect = [room.rects[0].x1, room.rects[0].y1, room.rects[0].x2 - room.rects[0].x1 + 1, room.rects[0].y2 - room.rects[0].y1 + 1]
  }

  const projection = projectStation(station)
  const spawnRect = station.rooms[spawnRoomId]?.rects[0]

  if (!spawnRect) {throw new Error('Spawn room has no floor rectangle')}

  const spawn = {
    x: Math.floor((spawnRect.x1 + spawnRect.x2) / 2),
    y: Math.floor((spawnRect.y1 + spawnRect.y2) / 2)
  }

  const declaredConnections = new Set(level.connections.map(([from, to]) => connectionKey(from ?? '', to ?? '')))
  const designIdByZone = Object.fromEntries(Object.entries(zoneIdByDesignId).map(([designId, zoneId]) => [zoneId, designId]))
  const doorCounts = new Map<string, number>()
  const undeclaredConnections = new Set<string>()

  for (const [a, b] of projection.doorSeams) {
    const aZone = projection.zoneAt(a)
    const bZone = projection.zoneAt(b)
    const aDesignId = aZone ? designIdByZone[aZone] : null
    const bDesignId = bZone ? designIdByZone[bZone] : null

    if (!aDesignId || !bDesignId) {
      throw new Error('Forum doorway seam references an unknown zone')
    }

    const key = connectionKey(aDesignId, bDesignId)

    if (!declaredConnections.has(key)) {
      undeclaredConnections.add(`${aDesignId} -> ${bDesignId}`)
    }

    doorCounts.set(key, (doorCounts.get(key) ?? 0) + 1)
  }

  if (undeclaredConnections.size) {
    throw new Error(`Forum geometry contains undeclared connections: ${[...undeclaredConnections].join(', ')}`)
  }

  for (const [from, to] of level.connections) {
    const fromId = zoneIdByDesignId[from]
    const toId = zoneIdByDesignId[to]

    if (!fromId || !toId || !rooms[fromId] || !rooms[toId]) {
      throw new Error(`Forum connection references unknown zone: ${from} -> ${to}`)
    }

    const seamCount = doorCounts.get(connectionKey(from, to)) ?? 0

    if (seamCount < level.navigation.minimumClearDoorLandingTiles) {
      throw new Error(`Forum doorway landing is narrower than ${level.navigation.minimumClearDoorLandingTiles} tiles: ${from} -> ${to}`)
    }
  }

  for (const room of level.rooms) {
    const id = zoneIdByDesignId[room.id]
    const rect = id ? station.rooms[id]?.rects[0] : null

    if (!rect) {throw new Error(`Missing Forum room geometry: ${room.id}`)}
    const target = { x: Math.floor((rect.x1 + rect.x2) / 2), y: Math.floor((rect.y1 + rect.y2) / 2) }

    if (!projection.findPath(spawn, target)) {throw new Error(`Forum room is unreachable from spawn: ${room.id}`)}
  }

  return { design: level, station, zoneIdByDesignId, presentationByZone, spawn, projection }
}

/** One shared Forum projection for navigation, the main viewer, and overview panes. */
export const FORUM_WORLD = createForumWorld(1)
