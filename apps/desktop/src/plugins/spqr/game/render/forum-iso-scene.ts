/**
 * Pure scene derivation for the isometric Forum.
 *
 * Takes the finished logical projection and turns it into a depth-sorted draw
 * list. No React, no stores, no mutation of the model. Two constraints shape it:
 *
 *  - **Node budget.** The Forum is 9,324 tiles, so floors are emitted per
 *    projected rectangle rather than per tile. A regression here shows up as
 *    pointer lag, not a failing assertion, which is why `sceneNodeCount` is
 *    asserted in tests.
 *  - **Guaranteed visibility.** Upper-left and upper-right faces are behind
 *    whatever they border, so they take the full architectural rise. The two
 *    camera-facing faces render as a low curb, so a watched agent can never be
 *    hidden by a near wall.
 */

import { itemFor } from '../items/catalog'
import type { ForumItemReadings } from '../item-signals'
import type { ForumZonePresentation } from '../model/forum'
import type { ProjectedProp, StationProjection, TilePoint } from '../model/station'
import {
  ISO_LAYER,
  type IsoChamfer,
  type IsoMetrics,
  type ScreenPoint,
  isoBounds,
  isoDepthKey,
  isoFootprintAnchor,
  isoFootprintSlices,
  isoProject,
  isoRectPath,
  isoSeamSegment,
  isoTileCenter,
  isoViewBox
} from './iso'

/** Painted height of a full-height back wall, per the art contract. */
export const BACK_WALL_RISE_PX = 42
/** Painted height of a camera-facing curb. Kept under one tile height. */
export const CURB_RISE_PX = 10

export type WallFace = 'nw' | 'ne' | 'se' | 'sw'

export type SceneFloor = {
  zoneId: string
  path: string
  fill: string
  stroke: string
  isCorridor: boolean
  depth: number
}

export type SceneWall = {
  zoneId: string
  face: WallFace
  kind: 'back' | 'curb'
  risePx: number
  /** Number of tile edges merged into this run. */
  run: number
  base: [ScreenPoint, ScreenPoint]
  depth: number
}

export type SceneProp = {
  id: string
  type: string
  /** Column strip index within the footprint. */
  slice: number
  blocksMovement: boolean
  /** Footprint outline of this strip, for the placeholder body and its shadow. */
  path: string
  /** Painted height above the ground, from the item catalog. */
  risePx: number
  /** Southern lattice corner of this strip, projected. */
  anchor: ScreenPoint
  /** Southern lattice corner of the WHOLE footprint, where the sprite anchors. */
  propAnchor: ScreenPoint
  /**
   * Column band this strip occupies, swept upward by the sprite height.
   *
   * A sprite is one image but depth is per column, so the same image is drawn
   * once per strip clipped to that strip's band. Without this a unit standing
   * south of a table's western end draws behind the whole table.
   */
  clip: string
  /** Sprite file name, or null when the art has not landed yet. */
  spriteFile: string | null
  spriteWidth: number
  spriteHeight: number
  spriteAnchorX: number
  spriteAnchorY: number
  title?: string
  display?: string
  depth: number
}

export type SceneSeam = { key: string; from: ScreenPoint; to: ScreenPoint; depth: number }
export type SceneLabel = { zoneId: string; name: string; at: ScreenPoint }

export type ForumIsoScene = {
  viewBox: string
  /** Left edge of the projected surface: negative, because tiles fan west. */
  minX: number
  minY: number
  width: number
  height: number
  floors: SceneFloor[]
  walls: SceneWall[]
  props: SceneProp[]
  seams: SceneSeam[]
  labels: SceneLabel[]
}

function chamfersFor(projection: StationProjection, zoneId: string): IsoChamfer[] {
  return projection.chamfers
    .filter(chamfer => chamfer.zoneId === zoneId)
    .map(chamfer => ({ point: chamfer.point, corner: chamfer.corner }))
}

/**
 * Walks one rectangle edge and merges adjacent void-facing tiles into runs, so
 * a 52-tile hall edge is a handful of nodes rather than 52.
 */
function wallRuns(
  projection: StationProjection,
  metrics: IsoMetrics,
  zoneId: string,
  rect: { x1: number; y1: number; x2: number; y2: number },
  face: WallFace
): SceneWall[] {
  const horizontal = face === 'ne' || face === 'sw'
  const start = horizontal ? rect.x1 : rect.y1
  const end = horizontal ? rect.x2 : rect.y2
  const kind = face === 'nw' || face === 'ne' ? 'back' : 'curb'
  const risePx = kind === 'back' ? BACK_WALL_RISE_PX : CURB_RISE_PX
  const runs: SceneWall[] = []

  let runStart: number | null = null

  const tileAt = (index: number): TilePoint => {
    if (face === 'nw') {return { x: rect.x1, y: index }}
    if (face === 'se') {return { x: rect.x2, y: index }}
    if (face === 'ne') {return { x: index, y: rect.y1 }}

    return { x: index, y: rect.y2 }
  }

  const outsideOf = (tile: TilePoint): TilePoint => {
    if (face === 'nw') {return { x: tile.x - 1, y: tile.y }}
    if (face === 'se') {return { x: tile.x + 1, y: tile.y }}
    if (face === 'ne') {return { x: tile.x, y: tile.y - 1 }}

    return { x: tile.x, y: tile.y + 1 }
  }

  const flush = (runEnd: number) => {
    if (runStart === null) {return}

    // Lattice edge for the run, on the face's own side of the rectangle.
    const lattice: [TilePoint, TilePoint] = horizontal
      ? face === 'ne'
        ? [{ x: runStart, y: rect.y1 }, { x: runEnd + 1, y: rect.y1 }]
        : [{ x: runStart, y: rect.y2 + 1 }, { x: runEnd + 1, y: rect.y2 + 1 }]
      : face === 'nw'
        ? [{ x: rect.x1, y: runStart }, { x: rect.x1, y: runEnd + 1 }]
        : [{ x: rect.x2 + 1, y: runStart }, { x: rect.x2 + 1, y: runEnd + 1 }]

    const deepest = horizontal
      ? tileAt(runEnd)
      : tileAt(runEnd)

    runs.push({
      zoneId,
      face,
      kind,
      risePx,
      run: runEnd - runStart + 1,
      base: [isoProject(metrics, lattice[0]), isoProject(metrics, lattice[1])],
      depth: isoDepthKey(isoFootprintAnchor(deepest, 1, 1), ISO_LAYER.wall)
    })

    runStart = null
  }

  for (let index = start; index <= end; index++) {
    const tile = tileAt(index)
    const isEdge = !projection.zoneAt(outsideOf(tile)) && Boolean(projection.zoneAt(tile))

    if (isEdge) {
      runStart ??= index
    } else {
      flush(index - 1)
    }
  }

  flush(end)

  return runs
}

/**
 * The footprint strip swept straight up by `sweep` pixels: a hexagon covering
 * every pixel of sprite art that belongs to this column.
 */
function sweptColumnPath(metrics: IsoMetrics, slice: { x: number; y: number; width: number; height: number }, sweep: number): string {
  const north = isoProject(metrics, { x: slice.x, y: slice.y })
  const east = isoProject(metrics, { x: slice.x + slice.width, y: slice.y })
  const south = isoProject(metrics, { x: slice.x + slice.width, y: slice.y + slice.height })
  const west = isoProject(metrics, { x: slice.x, y: slice.y + slice.height })
  const up = (point: ScreenPoint) => ({ x: point.x, y: point.y - sweep })
  const points = [up(west), up(north), up(east), east, south, west]

  return points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x},${point.y}`)
    .join(' ') + ' Z'
}

export function buildForumIsoScene(
  projection: StationProjection,
  presentationByZone: Record<string, ForumZonePresentation>,
  metrics: IsoMetrics,
  readings: ForumItemReadings = {}
): ForumIsoScene {
  const corridorIds = new Set(projection.corridorIds)

  const floors: SceneFloor[] = projection.allRects.map(rect => {
    const presentation = presentationByZone[rect.zoneId]
    const isCorridor = corridorIds.has(rect.zoneId)

    return {
      zoneId: rect.zoneId,
      path: isoRectPath(metrics, rect, chamfersFor(projection, rect.zoneId)),
      fill: presentation?.floorPalette[0] ?? '#76674e',
      stroke: presentation?.wallPalette[0] ?? '#b7a27a',
      isCorridor,
      depth: isoDepthKey({ x: rect.x1, y: rect.y1 }, ISO_LAYER.floor)
    }
  })

  const walls: SceneWall[] = []

  for (const rect of projection.allRects) {
    for (const face of ['nw', 'ne', 'se', 'sw'] as WallFace[]) {
      walls.push(...wallRuns(projection, metrics, rect.zoneId, rect, face))
    }
  }

  walls.sort((a, b) => a.depth - b.depth)

  const props: SceneProp[] = []

  for (const prop of projection.props) {
    const item = itemFor(prop.type)
    const reading = readings[prop.id]
    const spriteState = reading?.state ?? (item?.stateSprites ? 'unknown' : undefined)
    const risePx = item?.sprite.risePx ?? metrics.tileHeight
    const propAnchor = isoProject(metrics, isoFootprintAnchor({ x: prop.x, y: prop.y }, prop.width, prop.height))
    const sweep = item?.sprite.height ?? risePx + metrics.tileHeight

    isoFootprintSlices({ x: prop.x, y: prop.y }, prop.width, prop.height).forEach((slice, index) => {
      const anchorLattice = isoFootprintAnchor(slice, slice.width, slice.height)

      props.push({
        id: prop.id,
        type: prop.type,
        slice: index,
        blocksMovement: prop.blocksMovement,
        path: isoRectPath(metrics, {
          x1: slice.x,
          y1: slice.y,
          x2: slice.x + slice.width - 1,
          y2: slice.y + slice.height - 1
        }),
        risePx,
        anchor: isoProject(metrics, anchorLattice),
        propAnchor,
        clip: sweptColumnPath(metrics, slice, sweep),
        spriteFile: (spriteState && item?.stateSprites?.[spriteState]) ?? item?.sprite.file ?? null,
        spriteWidth: item?.sprite.width ?? 0,
        spriteHeight: item?.sprite.height ?? 0,
        spriteAnchorX: item?.sprite.anchorX ?? 0,
        spriteAnchorY: item?.sprite.anchorY ?? 0,
        title: reading?.title ?? (spriteState === 'unknown' ? 'Rubicon signal unavailable; item state unknown.' : undefined),
        display: reading?.display ?? (prop.type === 'miliarium-aureum' && spriteState === 'unknown' ? '?' : undefined),
        depth: isoDepthKey(anchorLattice, ISO_LAYER.prop, index)
      })
    })
  }

  props.sort((a, b) => a.depth - b.depth)

  const seams: SceneSeam[] = projection.doorSeams.map(seam => {
    const [from, to] = isoSeamSegment(metrics, seam)
    const [a, b] = seam

    return {
      key: `${a.x},${a.y}:${b.x},${b.y}`,
      from,
      to,
      depth: isoDepthKey(isoFootprintAnchor(b, 1, 1), ISO_LAYER.deadwork)
    }
  })

  const labels: SceneLabel[] = projection.roomIds.flatMap(zoneId => {
    const bounds = projection.zones[zoneId]
    const presentation = presentationByZone[zoneId]

    if (!bounds || !presentation) {return []}

    return [{
      zoneId,
      name: presentation.name,
      at: isoTileCenter(metrics, {
        x: Math.floor((bounds.x1 + bounds.x2) / 2),
        y: Math.floor((bounds.y1 + bounds.y2) / 2)
      })
    }]
  })

  const viewBox = isoViewBox(metrics, projection.cols, projection.rows)
  const bounds = isoBounds(metrics, projection.cols, projection.rows)

  return {
    viewBox,
    minX: bounds.minX,
    minY: bounds.minY,
    width: bounds.width,
    height: bounds.height,
    floors,
    walls,
    props,
    seams,
    labels
  }
}

/** Static node count, excluding units. Asserted against the budget in tests. */
export function sceneNodeCount(scene: ForumIsoScene): number {
  return scene.floors.length + scene.walls.length + scene.props.length + scene.seams.length + scene.labels.length
}

/** Merges live units into the prop queue so one depth order covers both. */
export function mergeUnitsByDepth<T extends { tile: TilePoint; id: string }>(
  scene: ForumIsoScene,
  units: T[]
): Array<{ kind: 'prop'; item: SceneProp; depth: number } | { kind: 'unit'; item: T; depth: number }> {
  const merged: Array<{ kind: 'prop'; item: SceneProp; depth: number } | { kind: 'unit'; item: T; depth: number }> = [
    ...scene.props.map(item => ({ kind: 'prop' as const, item, depth: item.depth })),
    ...units.map(item => ({
      kind: 'unit' as const,
      item,
      depth: isoDepthKey(isoFootprintAnchor(item.tile, 1, 1), ISO_LAYER.unit)
    }))
  ]

  return merged.sort((a, b) => a.depth - b.depth)
}

export type { ProjectedProp }
