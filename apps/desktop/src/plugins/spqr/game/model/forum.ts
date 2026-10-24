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

type ForumDesign = {
  id: string
  name: string
  version: number
  tileSizePx: number
  rooms: DesignRoom[]
  corridors: DesignCorridor[]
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

/** Convert the SPQR design layout to the documented v2 StarNet station save shape. */
export function createForumWorld(createdAt: number): ForumWorld {
  if (!Number.isFinite(createdAt) || createdAt < 0) {
    throw new Error('createdAt must be a non-negative number')
  }

  if (design.version !== 2) {
    throw new Error('Forum design version must be 2')
  }

  if (design.tileSizePx !== 12) {
    throw new Error('Forum design tile size must match the 12px station tile contract')
  }

  const zoneIdByDesignId: Record<string, string> = {}
  const rooms: Record<string, StationRoom> = {}
  const order: string[] = []
  const presentationByZone: Record<string, ForumZonePresentation> = {}
  let nextId = 1
  for (const room of design.rooms) {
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
  for (const corridor of design.corridors) {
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

  const spawnRoomId = zoneIdByDesignId[design.navigation.spawnRoom]
  if (!spawnRoomId || !rooms[spawnRoomId]) throw new Error(`Missing spawn room: ${design.navigation.spawnRoom}`)
  const station: StationDocument = {
    schema: 'starnet.station',
    version: 2,
    _nid: nextId,
    meta: {
      name: design.name,
      createdAt,
      tier: 0,
      spawnRoomId,
      trunkRoomId: spawnRoomId
    },
    rooms,
    order,
    props: [],
    belts: {},
    edges: []
  }
  const projection = projectStation(station)
  const spawnRect = rooms[spawnRoomId]?.rects[0]
  if (!spawnRect) throw new Error('Spawn room has no floor rectangle')
  const spawn = {
    x: Math.floor((spawnRect.x1 + spawnRect.x2) / 2),
    y: Math.floor((spawnRect.y1 + spawnRect.y2) / 2)
  }

  for (const [from, to] of design.connections) {
    const fromId = zoneIdByDesignId[from]
    const toId = zoneIdByDesignId[to]
    if (!fromId || !toId || !rooms[fromId] || !rooms[toId]) {
      throw new Error(`Forum connection references unknown zone: ${from} -> ${to}`)
    }
    const seamConnectsPair = projection.doorSeams.some(([a, b]) => {
      const aZone = projection.zoneAt(a)
      const bZone = projection.zoneAt(b)
      return (aZone === fromId && bZone === toId) || (aZone === toId && bZone === fromId)
    })
    if (!seamConnectsPair) throw new Error(`Forum connection is not geometrically adjacent: ${from} -> ${to}`)
  }
  for (const room of design.rooms) {
    const id = zoneIdByDesignId[room.id]
    const rect = id ? rooms[id]?.rects[0] : null
    if (!rect) throw new Error(`Missing Forum room geometry: ${room.id}`)
    const target = { x: Math.floor((rect.x1 + rect.x2) / 2), y: Math.floor((rect.y1 + rect.y2) / 2) }
    if (!projection.findPath(spawn, target)) throw new Error(`Forum room is unreachable from spawn: ${room.id}`)
  }
  return { design, station, zoneIdByDesignId, presentationByZone, spawn, projection }
}
