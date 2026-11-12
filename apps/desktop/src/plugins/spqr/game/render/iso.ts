/**
 * Pure 2:1 isometric projection for SPQR's levels.
 *
 * The logical model stays a square tile grid: `tileSize === 12` is a contract
 * asserted by the station model, and nothing here may change it. Screen tile
 * width is derived instead, so zoom never breaks the 2:1 ratio.
 *
 * Coordinates come in two flavours and mixing them is the main hazard:
 *  - a **tile** is a cell of the logical grid, addressed by its north-west cell
 *    index, as `StationProjection` already does;
 *  - a **lattice point** is a corner of that grid. Tile `(x, y)` owns the
 *    lattice corners `(x, y)`, `(x+1, y)`, `(x+1, y+1)` and `(x, y+1)`.
 *
 * `isoProject` takes lattice points. Tile centres go through `isoTileCenter`.
 * Everything in this module is total, deterministic, and free of React, stores
 * and model imports beyond types.
 */

import type { DoorSeam, TilePoint, TileRect } from '../model/station'

export type ScreenPoint = { x: number; y: number }
export type TileVector = { x: number; y: number }

export type IsoOptions = {
  /** Logical tile size. Always 12 for the Forum; passed in rather than assumed. */
  tileSize: number
  zoom?: number
  /** Screen pixels one elevation step raises a sprite. Defaults to half a tile height. */
  elevationUnit?: number
}

export type IsoMetrics = {
  tileSize: number
  zoom: number
  /** Full diamond width, always twice the height. */
  tileWidth: number
  tileHeight: number
  halfWidth: number
  halfHeight: number
  elevationUnit: number
}

/** Draw bands, low to high. Within a band, depth decides order. */
export type IsoLayer = 0 | 1 | 2 | 3 | 4 | 5
export const ISO_LAYER = {
  floor: 0 as IsoLayer,
  deadwork: 1 as IsoLayer,
  prop: 2 as IsoLayer,
  wall: 3 as IsoLayer,
  unit: 4 as IsoLayer,
  fx: 5 as IsoLayer
} as const

export type IsoChamfer = { point: TilePoint; corner: 'tl' | 'tr' | 'bl' | 'br' }
export type FootprintSlice = { x: number; y: number; width: number; height: number }

const LAYER_STRIDE = 10_000_000
const DEPTH_STRIDE = 1_000

export function createIsoMetrics({ tileSize, zoom = 1, elevationUnit }: IsoOptions): IsoMetrics {
  if (!Number.isFinite(tileSize) || tileSize <= 0) {throw new Error('tileSize must be a positive number')}
  if (!Number.isFinite(zoom) || zoom <= 0) {throw new Error('zoom must be a positive number')}

  const halfWidth = tileSize * zoom
  const halfHeight = halfWidth / 2

  return {
    tileSize,
    zoom,
    tileWidth: halfWidth * 2,
    tileHeight: halfHeight * 2,
    halfWidth,
    halfHeight,
    elevationUnit: elevationUnit ?? halfHeight
  }
}

/** Projects a lattice point. `elevation` lifts the result straight up the screen. */
export function isoProject(metrics: IsoMetrics, lattice: TilePoint, elevation = 0): ScreenPoint {
  return {
    x: (lattice.x - lattice.y) * metrics.halfWidth,
    y: (lattice.x + lattice.y) * metrics.halfHeight - elevation * metrics.elevationUnit
  }
}

/** Screen position of a tile's centre, which is where units and labels sit. */
export function isoTileCenter(metrics: IsoMetrics, tile: TilePoint, elevation = 0): ScreenPoint {
  return {
    x: (tile.x - tile.y) * metrics.halfWidth,
    y: (tile.x + tile.y + 1) * metrics.halfHeight - elevation * metrics.elevationUnit
  }
}

/** Inverse of {@link isoProject}, in fractional lattice space. */
export function isoUnproject(metrics: IsoMetrics, screen: ScreenPoint): TileVector {
  const horizontal = screen.x / metrics.halfWidth
  const vertical = screen.y / metrics.halfHeight

  return { x: (vertical + horizontal) / 2, y: (vertical - horizontal) / 2 }
}

/**
 * The tile under a screen point. This is the click path; it has no jsdom
 * coverage of its own because `getScreenCTM` is unavailable there, so its
 * correctness rests on the project/pick round-trip tests.
 */
export function isoPickTile(metrics: IsoMetrics, screen: ScreenPoint): TilePoint {
  const fractional = isoUnproject(metrics, screen)

  return { x: Math.floor(fractional.x), y: Math.floor(fractional.y) }
}

function trim(value: number): string {
  const rounded = Math.round(value * 1000) / 1000

  return Object.is(rounded, -0) ? '0' : String(rounded)
}

function pathOf(points: ScreenPoint[]): string {
  return points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${trim(point.x)},${trim(point.y)}`)
    .join(' ') + ' Z'
}

/** One tile as a closed diamond. */
export function isoDiamond(metrics: IsoMetrics, tile: TilePoint): string {
  return pathOf([
    isoProject(metrics, { x: tile.x, y: tile.y }),
    isoProject(metrics, { x: tile.x + 1, y: tile.y }),
    isoProject(metrics, { x: tile.x + 1, y: tile.y + 1 }),
    isoProject(metrics, { x: tile.x, y: tile.y + 1 })
  ])
}

/**
 * An inclusive tile rectangle as a closed outline, with chamfered corners cut
 * rather than drawn square. The model blocks one tile per convex corner, so a
 * plain rhombus would paint floor over a tile nothing can stand on.
 */
export function isoRectPath(metrics: IsoMetrics, rect: TileRect, chamfers: IsoChamfer[] = []): string {
  const { x1, y1, x2, y2 } = rect
  const corners: Array<{ corner: IsoChamfer['corner']; tile: TilePoint; lattice: TilePoint; cut: [TilePoint, TilePoint] }> = [
    { corner: 'tl', tile: { x: x1, y: y1 }, lattice: { x: x1, y: y1 }, cut: [{ x: x1 + 1, y: y1 }, { x: x1, y: y1 + 1 }] },
    { corner: 'tr', tile: { x: x2, y: y1 }, lattice: { x: x2 + 1, y: y1 }, cut: [{ x: x2 + 1, y: y1 + 1 }, { x: x2, y: y1 }] },
    { corner: 'br', tile: { x: x2, y: y2 }, lattice: { x: x2 + 1, y: y2 + 1 }, cut: [{ x: x2, y: y2 + 1 }, { x: x2 + 1, y: y2 }] },
    { corner: 'bl', tile: { x: x1, y: y2 }, lattice: { x: x1, y: y2 + 1 }, cut: [{ x: x1, y: y2 }, { x: x1 + 1, y: y2 + 1 }] }
  ]

  const points: ScreenPoint[] = []

  for (const entry of corners) {
    const chamfered = chamfers.some(chamfer =>
      chamfer.corner === entry.corner && chamfer.point.x === entry.tile.x && chamfer.point.y === entry.tile.y)

    if (chamfered) {
      // Walk in along both edges instead of turning the square corner.
      const [first, second] = entry.cut

      points.push(isoProject(metrics, entry.corner === 'tl' || entry.corner === 'br' ? second : first))
      points.push(isoProject(metrics, entry.corner === 'tl' || entry.corner === 'br' ? first : second))
    } else {
      points.push(isoProject(metrics, entry.lattice))
    }
  }

  return pathOf(points)
}

/** The shared edge between two cardinally adjacent tiles, as a screen segment. */
export function isoSeamSegment(metrics: IsoMetrics, [from, to]: DoorSeam): [ScreenPoint, ScreenPoint] {
  if (from.y !== to.y) {
    const y = Math.max(from.y, to.y)

    return [isoProject(metrics, { x: from.x, y }), isoProject(metrics, { x: from.x + 1, y })]
  }

  const x = Math.max(from.x, to.x)

  return [isoProject(metrics, { x, y: from.y }), isoProject(metrics, { x, y: from.y + 1 })]
}

/**
 * The lattice corner a sprite is anchored on: the southernmost point of its
 * footprint, which is the bottom-centre pixel of its PNG. Depth sorts on this,
 * never on canvas size or visible sprite top.
 */
export function isoFootprintAnchor(tile: TilePoint, width: number, height: number): TilePoint {
  return { x: tile.x + width, y: tile.y + height }
}

/**
 * Splits a footprint into one column strip per tile of width.
 *
 * A multi-tile prop cannot be depth-sorted as a single point: keyed on its own
 * southern corner, an 8x2 table draws over a unit standing south of its western
 * end. Slicing per column restores a correct order against every neighbour.
 */
export function isoFootprintSlices(tile: TilePoint, width: number, height: number): FootprintSlice[] {
  const slices: FootprintSlice[] = []

  for (let offset = 0; offset < width; offset++) {
    slices.push({ x: tile.x + offset, y: tile.y, width: 1, height })
  }

  return slices
}

/**
 * Sort key: layer band first, then screen depth, then a caller tie-break.
 * Larger means nearer the camera, so ascending order paints back to front.
 */
export function isoDepthKey(lattice: TilePoint, layer: IsoLayer = 0, tieBreak = 0): number {
  return layer * LAYER_STRIDE + (lattice.x + lattice.y) * DEPTH_STRIDE + tieBreak
}

/** Screen extent of a `cols` x `rows` tile field, including its western overhang. */
export function isoBounds(metrics: IsoMetrics, cols: number, rows: number): {
  minX: number
  minY: number
  width: number
  height: number
} {
  return {
    minX: -rows * metrics.halfWidth,
    minY: 0,
    width: (cols + rows) * metrics.halfWidth,
    height: (cols + rows) * metrics.halfHeight
  }
}

export function isoViewBox(metrics: IsoMetrics, cols: number, rows: number): string {
  const bounds = isoBounds(metrics, cols, rows)

  return `${trim(bounds.minX)} ${trim(bounds.minY)} ${trim(bounds.width)} ${trim(bounds.height)}`
}
