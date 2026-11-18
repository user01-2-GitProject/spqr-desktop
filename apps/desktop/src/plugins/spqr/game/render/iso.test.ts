import { expect, test } from 'vitest'

import { createForumWorld } from '../model/forum'
import {
  createIsoMetrics,
  isoBounds,
  isoDepthKey,
  isoDiamond,
  isoFootprintAnchor,
  isoFootprintSlices,
  isoPickTile,
  isoProject,
  isoRectPath,
  isoSeamSegment,
  isoTileCenter,
  isoUnproject,
  isoViewBox
} from './iso'

test('derives a 2:1 diamond from the 12px logical tile contract', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })

  expect(metrics.tileWidth).toBe(24)
  expect(metrics.tileHeight).toBe(12)
  expect(metrics.halfWidth).toBe(12)
  expect(metrics.halfHeight).toBe(6)
})

test('scales width and height together so the 2:1 ratio survives zoom', () => {
  const metrics = createIsoMetrics({ tileSize: 12, zoom: 2 })

  expect(metrics.tileWidth).toBe(48)
  expect(metrics.tileHeight).toBe(24)
  expect(metrics.tileWidth / metrics.tileHeight).toBe(2)
})

test('projects the lattice origin with the published isometric formula', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })

  expect(isoProject(metrics, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 })
  expect(isoProject(metrics, { x: 1, y: 0 })).toEqual({ x: 12, y: 6 })
  expect(isoProject(metrics, { x: 0, y: 1 })).toEqual({ x: -12, y: 6 })
  expect(isoProject(metrics, { x: 3, y: 2 })).toEqual({ x: 12, y: 30 })
})

test('raises a projected point by whole elevation units without moving it sideways', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })
  const ground = isoProject(metrics, { x: 4, y: 4 })
  const raised = isoProject(metrics, { x: 4, y: 4 }, 1)

  expect(raised.x).toBe(ground.x)
  expect(ground.y - raised.y).toBe(metrics.elevationUnit)
})

test('places a tile centre half a tile below its lattice origin', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })

  expect(isoTileCenter(metrics, { x: 0, y: 0 })).toEqual({ x: 0, y: 6 })
  expect(isoTileCenter(metrics, { x: 2, y: 1 })).toEqual({ x: 12, y: 24 })
})

test('unprojects a screen point back to fractional tile space', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })

  expect(isoUnproject(metrics, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 })
  expect(isoUnproject(metrics, { x: 12, y: 6 })).toEqual({ x: 1, y: 0 })
  expect(isoUnproject(metrics, { x: 0, y: 12 })).toEqual({ x: 1, y: 1 })
})

test('round-trips every tile of the real Forum through project and pick', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })
  const { projection } = createForumWorld(1)

  expect(projection.cols * projection.rows).toBeGreaterThan(7000)

  let checked = 0

  for (let y = 0; y < projection.rows; y++) {
    for (let x = 0; x < projection.cols; x++) {
      const picked = isoPickTile(metrics, isoTileCenter(metrics, { x, y }))

      expect(picked).toEqual({ x, y })
      checked++
    }
  }

  expect(checked).toBe(projection.cols * projection.rows)
})

test('round-trips every tile at a non-unit zoom as well', () => {
  const metrics = createIsoMetrics({ tileSize: 12, zoom: 1.75 })

  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      expect(isoPickTile(metrics, isoTileCenter(metrics, { x, y }))).toEqual({ x, y })
    }
  }
})

test('draws a closed four-corner diamond for one tile', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })
  const path = isoDiamond(metrics, { x: 0, y: 0 })

  expect(path.startsWith('M ')).toBe(true)
  expect(path.endsWith(' Z')).toBe(true)
  expect(path.match(/L /g)?.length).toBe(3)
  expect(path).toContain('0,0')
  expect(path).toContain('12,6')
  expect(path).toContain('0,12')
  expect(path).toContain('-12,6')
})

test('draws an inclusive rectangle as its four projected lattice corners', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })
  const path = isoRectPath(metrics, { x1: 0, y1: 0, x2: 1, y2: 1 })

  expect(path.match(/L /g)?.length).toBe(3)
  expect(path).toContain('24,12')
  expect(path).toContain('-24,12')
  expect(path).toContain('0,24')
})

test('cuts a chamfered corner into the rectangle outline', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })
  const plain = isoRectPath(metrics, { x1: 0, y1: 0, x2: 3, y2: 3 })
  const chamfered = isoRectPath(metrics, { x1: 0, y1: 0, x2: 3, y2: 3 }, [
    { point: { x: 0, y: 0 }, corner: 'tl' }
  ])

  expect(chamfered).not.toBe(plain)
  expect((chamfered.match(/L /g)?.length ?? 0)).toBeGreaterThan(plain.match(/L /g)?.length ?? 0)
})

test('anchors a footprint on its southern lattice corner', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })

  expect(isoFootprintAnchor({ x: 0, y: 0 }, 1, 1)).toEqual({ x: 1, y: 1 })
  expect(isoFootprintAnchor({ x: 5, y: 7 }, 3, 3)).toEqual({ x: 8, y: 10 })

  // Matches the published art anchor formula for a 3x3 prop.
  const anchor = isoProject(metrics, isoFootprintAnchor({ x: 5, y: 7 }, 3, 3))

  expect(anchor).toEqual({ x: (5 + 3 - 7 - 3) * 12, y: (5 + 3 + 7 + 3) * 6 })
})

test('sorts nearer tiles after farther tiles within one layer', () => {
  const far = isoDepthKey({ x: 0, y: 0 })
  const mid = isoDepthKey({ x: 2, y: 1 })
  const near = isoDepthKey({ x: 9, y: 9 })

  expect(far).toBeLessThan(mid)
  expect(mid).toBeLessThan(near)
})

test('keeps every layer band strictly above the one below it', () => {
  const floorNearest = isoDepthKey({ x: 999, y: 999 }, 0)
  const unitFarthest = isoDepthKey({ x: 0, y: 0 }, 4)

  expect(floorNearest).toBeLessThan(unitFarthest)
})

test('breaks ties deterministically without crossing a depth step', () => {
  const a = isoDepthKey({ x: 3, y: 3 }, 2, 0)
  const b = isoDepthKey({ x: 3, y: 3 }, 2, 7)
  const nextTile = isoDepthKey({ x: 4, y: 3 }, 2, 0)

  expect(a).toBeLessThan(b)
  expect(b).toBeLessThan(nextTile)
})

test('slices a wide prop into one column strip per tile', () => {
  const slices = isoFootprintSlices({ x: 10, y: 10 }, 8, 2)

  expect(slices).toHaveLength(8)
  expect(slices[0]).toEqual({ x: 10, y: 10, width: 1, height: 2 })
  expect(slices[7]).toEqual({ x: 17, y: 10, width: 1, height: 2 })
})

test('slices a wide prop so a unit in front of it still draws later', () => {
  // A single depth key per footprint cannot be right for every neighbour:
  // keyed on its southern corner, an 8x2 table would swallow a unit standing
  // south of its western end. Column slicing is what makes the order correct.
  const slices = isoFootprintSlices({ x: 10, y: 10 }, 8, 2)
  const strip = slices.find(slice => slice.x === 12)

  expect(strip).toBeDefined()

  if (!strip) {return}

  const stripKey = isoDepthKey(isoFootprintAnchor(strip, strip.width, strip.height), 2)
  const unitInFront = isoDepthKey(isoFootprintAnchor({ x: 12, y: 13 }, 1, 1), 2)
  const unitBehind = isoDepthKey(isoFootprintAnchor({ x: 12, y: 8 }, 1, 1), 2)

  expect(stripKey).toBeLessThan(unitInFront)
  expect(unitBehind).toBeLessThan(stripKey)
})

test('a single key for the whole footprint would get that order wrong', () => {
  // Guards the reason slicing exists, so nobody "simplifies" it back.
  const wholeTable = isoDepthKey(isoFootprintAnchor({ x: 10, y: 10 }, 8, 2), 2)
  const unitInFront = isoDepthKey(isoFootprintAnchor({ x: 12, y: 13 }, 1, 1), 2)

  expect(wholeTable).toBeGreaterThan(unitInFront)
})

test('projects a door seam as a single tile edge', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })
  const [from, to] = isoSeamSegment(metrics, [{ x: 0, y: 0 }, { x: 1, y: 0 }])

  expect(from).toEqual({ x: 12, y: 6 })
  expect(to).toEqual({ x: 0, y: 12 })
})

test('bounds the whole Forum at twice as wide as it is tall', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })
  const bounds = isoBounds(metrics, 126, 74)

  expect(bounds.width).toBe(2400)
  expect(bounds.height).toBe(1200)
  expect(bounds.width / bounds.height).toBe(2)
  expect(bounds.minX).toBe(-888)
})

test('emits a viewBox that contains the negative western half of the map', () => {
  const metrics = createIsoMetrics({ tileSize: 12 })

  expect(isoViewBox(metrics, 126, 74)).toBe('-888 0 2400 1200')
})
