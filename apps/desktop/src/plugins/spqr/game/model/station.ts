/** Pure station data and geometry projection for SPQR's levels. */

export type TileRect = { x1: number; y1: number; x2: number; y2: number }
export type TilePoint = { x: number; y: number }
export type StationProp = {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  blocksMovement: boolean
}

export type StationRoom = {
  id: string
  kind: 'hab' | 'bridge' | 'lab' | 'factory' | 'quarters' | 'storage' | 'corridor'
  name: string
  rects: TileRect[]
  floorStyle: string
  floorMat: string | null
  wallStyle: string | null
  wallMat: string | null
  hullStyle: string | null
  hullMat: string | null
  tier: number
  floorPaint: Record<string, string>
}

/** The v2 station document shape used by StarNet's WorldModel. */
export type StationDocument = {
  schema: 'starnet.station'
  version: 2
  _nid: number
  meta: {
    name: string
    createdAt: number
    tier: number
    spawnRoomId: string | null
    trunkRoomId: string | null
  }
  rooms: Record<string, StationRoom>
  order: string[]
  props: StationProp[]
  belts: Record<string, never>
  edges: never[]
}

export type ProjectedRect = TileRect & { zoneId: string }
export type ZoneBounds = TileRect
export type DoorSeam = [TilePoint, TilePoint]
export type ProjectedChamfer = { point: TilePoint; zoneId: string; corner: 'tl' | 'tr' | 'bl' | 'br' }
export type ProjectedProp = Omit<StationProp, 'x' | 'y'> & TilePoint

export type StationProjection = {
  tileSize: 12
  margin: 3
  cols: number
  rows: number
  /** World coordinate of local tile (0, 0). */
  origin: TilePoint
  roomIds: string[]
  corridorIds: string[]
  zones: Record<string, ZoneBounds>
  allRects: ProjectedRect[]
  zoneGrid: Array<string | null>
  doorSeams: DoorSeam[]
  /** Rounded corners for the later renderer pass, including corridor corners. */
  chamfers: ProjectedChamfer[]
  /** Local tile keys blocked by room chamfers or solid prop footprints. */
  blockedTiles: ReadonlySet<string>
  props: ProjectedProp[]
  zoneAt: (local: TilePoint) => string | null
  isWalkable: (local: TilePoint) => boolean
  canStepGeometry: (from: TilePoint, to: TilePoint) => boolean
  canStep: (from: TilePoint, to: TilePoint, sealedZoneIds?: ReadonlySet<string>) => boolean
  worldToLocal: (world: TilePoint) => TilePoint
  localToWorld: (local: TilePoint) => TilePoint
  nearestWalkable: (world: TilePoint, occupied?: ReadonlySet<string>) => TilePoint | null
  findPath: (fromWorld: TilePoint, toWorld: TilePoint, sealedZoneIds?: ReadonlySet<string>) => TilePoint[] | null
}

const TILE_SIZE = 12 as const
const MARGIN = 3 as const
const MAX_SPAN = 240
const ROOM_ID_RE = /^[a-z][a-z0-9_-]{0,63}$/
const ROOM_KINDS = new Set<StationRoom['kind']>(['hab', 'bridge', 'lab', 'factory', 'quarters', 'storage', 'corridor'])

const cardinalSteps: TilePoint[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 }
]

function assertInteger(value: number, label: string): void {
  if (!Number.isInteger(value)) {throw new Error(`${label} must be an integer tile coordinate`)}
}

function assertRect(rect: TileRect, room: StationRoom): void {
  assertInteger(rect.x1, `${room.id}.x1`)
  assertInteger(rect.y1, `${room.id}.y1`)
  assertInteger(rect.x2, `${room.id}.x2`)
  assertInteger(rect.y2, `${room.id}.y2`)

  if (rect.x2 < rect.x1 || rect.y2 < rect.y1) {throw new Error(`${room.id} has an inverted rectangle`)}
  const width = rect.x2 - rect.x1 + 1
  const height = rect.y2 - rect.y1 + 1
  const tooSmall = room.kind === 'corridor' ? Math.max(width, height) < 2 : width < 3 || height < 3

  if (tooSmall) {throw new Error(`${room.id} is below the minimum footprint for ${room.kind}`)}
}

function pointKey(point: TilePoint): string {
  return `${point.x},${point.y}`
}

/**
 * Projects signed world tile rectangles into a bounded local grid, deriving
 * walkable zone seams from adjacency as StarNet's WorldModel does. Callers can
 * close selected room boundaries, block room chamfers and solid prop footprints,
 * while keeping corridor corners walkable. Rounded art corners remain separate.
 */
export function projectStation(document: StationDocument): StationProjection {
  const orderedRooms = document.order.map(id => {
    const room = document.rooms[id]

    if (!room || room.id !== id) {throw new Error(`Station order references missing room: ${id}`)}
    if (!ROOM_ID_RE.test(room.id) || !ROOM_KINDS.has(room.kind) || typeof room.name !== 'string' || !room.name.trim() || room.name.length > 64) {
      throw new Error(`Station room has invalid identity or presentation: ${id}`)
    }

    if (!room.rects.length) {throw new Error(`${id} has no geometry`)}
    room.rects.forEach(rect => assertRect(rect, room))

    return room
  })

  if (!orderedRooms.length) {throw new Error('A station needs at least one room')}

  const roomByTile = new Map<string, string>()
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const room of orderedRooms) {
    for (const rect of room.rects) {
      minX = Math.min(minX, rect.x1)
      minY = Math.min(minY, rect.y1)
      maxX = Math.max(maxX, rect.x2)
      maxY = Math.max(maxY, rect.y2)

      for (let y = rect.y1; y <= rect.y2; y++) {
        for (let x = rect.x1; x <= rect.x2; x++) {
          const key = pointKey({ x, y })

          if (roomByTile.has(key)) {throw new Error(`Rooms overlap at ${key}`)}
          roomByTile.set(key, room.id)
        }
      }
    }
  }

  if (maxX - minX + 1 > MAX_SPAN || maxY - minY + 1 > MAX_SPAN) {
    throw new Error(`Station footprint exceeds ${MAX_SPAN} tiles on an axis`)
  }

  const origin = { x: minX - MARGIN, y: minY - MARGIN }
  const cols = maxX - minX + 1 + MARGIN * 2
  const rows = maxY - minY + 1 + MARGIN * 2
  const index = (point: TilePoint) => point.y * cols + point.x
  const zoneGrid = new Array<string | null>(cols * rows).fill(null)
  const zones: Record<string, ZoneBounds> = {}
  const allRects: ProjectedRect[] = []
  const roomIds: string[] = []
  const corridorIds: string[] = []

  for (const room of orderedRooms) {
    if (room.kind === 'corridor') {corridorIds.push(room.id)}
    else {roomIds.push(room.id)}

    let x1 = Infinity
    let y1 = Infinity
    let x2 = -Infinity
    let y2 = -Infinity

    for (const rect of room.rects) {
      const local = {
        x1: rect.x1 - origin.x,
        y1: rect.y1 - origin.y,
        x2: rect.x2 - origin.x,
        y2: rect.y2 - origin.y
      }

      allRects.push({ ...local, zoneId: room.id })

      for (let y = local.y1; y <= local.y2; y++) {
        for (let x = local.x1; x <= local.x2; x++) {zoneGrid[index({ x, y })] = room.id}
      }

      x1 = Math.min(x1, local.x1)
      y1 = Math.min(y1, local.y1)
      x2 = Math.max(x2, local.x2)
      y2 = Math.max(y2, local.y2)
    }

    zones[room.id] = { x1, y1, x2, y2 }
  }

  const zoneAt = (point: TilePoint) => {
    if (point.x < 0 || point.y < 0 || point.x >= cols || point.y >= rows) {return null}

    return zoneGrid[index(point)]
  }

  const doorSeams: DoorSeam[] = []
  const doorKeys = new Set<string>()

  const addDoor = (a: TilePoint, b: TilePoint) => {
    const forward = `${pointKey(a)}>${pointKey(b)}`
    const reverse = `${pointKey(b)}>${pointKey(a)}`

    if (doorKeys.has(forward)) {return}
    doorKeys.add(forward)
    doorKeys.add(reverse)
    doorSeams.push([a, b])
  }

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const here = { x, y }
      const zone = zoneAt(here)

      if (!zone) {continue}
      const east = { x: x + 1, y }
      const south = { x, y: y + 1 }
      const eastZone = zoneAt(east)
      const southZone = zoneAt(south)

      if (eastZone && eastZone !== zone) {addDoor(here, east)}

      if (southZone && southZone !== zone) {addDoor(here, south)}
    }
  }

  const doorSet = new Set(doorKeys)

  const canStepGeometry = (from: TilePoint, to: TilePoint) => {
    const dx = Math.abs(from.x - to.x)
    const dy = Math.abs(from.y - to.y)

    if (dx + dy !== 1 || !zoneAt(to)) {return false}
    const fromZone = zoneAt(from)
    const toZone = zoneAt(to)

    if (fromZone === toZone) {return Boolean(fromZone)}

    return doorSet.has(`${pointKey(from)}>${pointKey(to)}`)
  }

  const chamfers: ProjectedChamfer[] = []
  const blockedTiles = new Set<string>()
  const isVoid = (point: TilePoint) => !zoneAt(point)

  for (const room of orderedRooms) {
    for (const rect of room.rects) {
      const local = {
        x1: rect.x1 - origin.x,
        y1: rect.y1 - origin.y,
        x2: rect.x2 - origin.x,
        y2: rect.y2 - origin.y
      }
      const corners = [
        { x: local.x1, y: local.y1, corner: 'tl' as const, sides: [{ x: local.x1 - 1, y: local.y1 }, { x: local.x1, y: local.y1 - 1 }] },
        { x: local.x2, y: local.y1, corner: 'tr' as const, sides: [{ x: local.x2 + 1, y: local.y1 }, { x: local.x2, y: local.y1 - 1 }] },
        { x: local.x1, y: local.y2, corner: 'bl' as const, sides: [{ x: local.x1 - 1, y: local.y2 }, { x: local.x1, y: local.y2 + 1 }] },
        { x: local.x2, y: local.y2, corner: 'br' as const, sides: [{ x: local.x2 + 1, y: local.y2 }, { x: local.x2, y: local.y2 + 1 }] }
      ]

      for (const { x, y, corner, sides } of corners) {
        if (!sides.every(isVoid)) {continue}
        const point = { x, y }

        chamfers.push({ point, zoneId: room.id, corner })

        if (room.kind !== 'corridor') {blockedTiles.add(pointKey(point))}
      }
    }
  }

  const projectedProps: ProjectedProp[] = []
  const propIds = new Set<string>()

  for (const prop of document.props) {
    if (!prop.id || propIds.has(prop.id)) {throw new Error(`Station prop ID is missing or duplicated: ${prop.id}`)}
    propIds.add(prop.id)

    if (!prop.type || typeof prop.blocksMovement !== 'boolean'
      || ![prop.x, prop.y, prop.width, prop.height].every(Number.isInteger) || prop.width < 1 || prop.height < 1) {
      throw new Error(`Station prop has invalid geometry: ${prop.id}`)
    }

    const local = { x: prop.x - origin.x, y: prop.y - origin.y }
    let containingZone: string | null = null

    for (let y = local.y; y < local.y + prop.height; y++) {
      for (let x = local.x; x < local.x + prop.width; x++) {
        const zone = zoneAt({ x, y })

        if (!zone || containingZone && zone !== containingZone) {throw new Error(`Station prop extends beyond one floor zone: ${prop.id}`)}
        containingZone = zone

        if (prop.blocksMovement && blockedTiles.has(pointKey({ x, y }))) {throw new Error(`Station prop overlaps a blocked chamfer: ${prop.id}`)}
        if (prop.blocksMovement && projectedProps.some(other => other.blocksMovement
          && x >= other.x && x < other.x + other.width
          && y >= other.y && y < other.y + other.height)) {
          throw new Error(`Solid station props overlap at ${x},${y}`)
        }
      }
    }

    const projected = { ...prop, x: local.x, y: local.y }

    projectedProps.push(projected)

    if (prop.blocksMovement) {
      for (let y = local.y; y < local.y + prop.height; y++) {
        for (let x = local.x; x < local.x + prop.width; x++) {blockedTiles.add(pointKey({ x, y }))}
      }
    }
  }

  const isWalkable = (local: TilePoint) => Boolean(zoneAt(local)) && !blockedTiles.has(pointKey(local))

  const canStep = (from: TilePoint, to: TilePoint, sealedZoneIds: ReadonlySet<string> = new Set()) => {
    if (!canStepGeometry(from, to) || blockedTiles.has(pointKey(to))) {return false}
    const fromZone = zoneAt(from)
    const toZone = zoneAt(to)

    return fromZone === toZone || !sealedZoneIds.has(fromZone ?? '') && !sealedZoneIds.has(toZone ?? '')
  }

  const worldToLocal = (world: TilePoint) => ({ x: world.x - origin.x, y: world.y - origin.y })
  const localToWorld = (local: TilePoint) => ({ x: local.x + origin.x, y: local.y + origin.y })

  const nearestWalkable = (world: TilePoint, occupied: ReadonlySet<string> = new Set()): TilePoint | null => {
    const local = worldToLocal(world)
    const zoneId = zoneAt(local)

    if (!zoneId) {return null}
    const bounds = zones[zoneId]
    const candidates: TilePoint[] = []

    if (!bounds) {return null}

    for (let y = bounds.y1; y <= bounds.y2; y++) {
      for (let x = bounds.x1; x <= bounds.x2; x++) {
        const candidate = { x, y }

        if (zoneAt(candidate) === zoneId && isWalkable(candidate) && !occupied.has(pointKey(localToWorld(candidate)))) {candidates.push(candidate)}
      }
    }

    if (!candidates.length) {
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const candidate = { x, y }

          if (zoneAt(candidate) && isWalkable(candidate) && !occupied.has(pointKey(localToWorld(candidate)))) {candidates.push(candidate)}
        }
      }
    }

    candidates.sort((a, b) => Math.abs(a.x - local.x) + Math.abs(a.y - local.y) - Math.abs(b.x - local.x) - Math.abs(b.y - local.y))

    return candidates[0] ? localToWorld(candidates[0]) : null
  }

  const findPath = (fromWorld: TilePoint, toWorld: TilePoint, sealedZoneIds: ReadonlySet<string> = new Set()): TilePoint[] | null => {
    const start = worldToLocal(fromWorld)
    const goal = worldToLocal(toWorld)

    if (!zoneAt(start) || !isWalkable(goal)) {return null}
    const queue = [start]
    const previous = new Map<string, TilePoint | null>([[pointKey(start), null]])

    for (let cursor = 0; cursor < queue.length; cursor++) {
      const current = queue[cursor]

      if (!current) {continue}

      if (current.x === goal.x && current.y === goal.y) {break}

      for (const step of cardinalSteps) {
        const next = { x: current.x + step.x, y: current.y + step.y }
        const key = pointKey(next)

        if (previous.has(key) || !canStep(current, next, sealedZoneIds)) {continue}
        previous.set(key, current)
        queue.push(next)
      }
    }

    const goalKey = pointKey(goal)

    if (!previous.has(goalKey)) {return null}
    const path: TilePoint[] = []
    let current: TilePoint | null | undefined = goal

    while (current) {
      path.push(localToWorld(current))
      current = previous.get(pointKey(current))
    }

    return path.reverse()
  }

  return {
    tileSize: TILE_SIZE,
    margin: MARGIN,
    cols,
    rows,
    origin,
    roomIds,
    corridorIds,
    zones,
    allRects,
    zoneGrid,
    doorSeams,
    chamfers,
    blockedTiles,
    props: projectedProps,
    zoneAt,
    isWalkable,
    canStepGeometry,
    canStep,
    worldToLocal,
    localToWorld,
    nearestWalkable,
    findPath
  }
}
