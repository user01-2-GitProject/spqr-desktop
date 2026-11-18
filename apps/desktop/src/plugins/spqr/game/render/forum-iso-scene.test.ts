import { expect, test } from 'vitest'

import { createForumWorld } from '../model/forum'
import { buildForumIsoScene, sceneNodeCount } from './forum-iso-scene'
import { createIsoMetrics, isoViewBox } from './iso'

const metrics = createIsoMetrics({ tileSize: 12 })
const world = createForumWorld(1)
const scene = buildForumIsoScene(world.projection, world.presentationByZone, metrics)

test('draws one floor polygon per projected rect, not one per tile', () => {
  expect(scene.floors).toHaveLength(world.projection.allRects.length)
  expect(world.projection.cols * world.projection.rows).toBeGreaterThan(7000)
  expect(scene.floors.length).toBeLessThan(40)
})

test('keeps the static scene inside the node budget', () => {
  // 9,324 tiles makes one node per tile impossible; pointer lag is the symptom
  // of a regression here and no test would otherwise catch it.
  expect(sceneNodeCount(scene)).toBeLessThan(1500)
})

test('emits walls only where the neighbouring tile is void', () => {
  expect(scene.walls.length).toBeGreaterThan(0)

  for (const wall of scene.walls) {
    expect(wall.run).toBeGreaterThan(0)
    expect(['back', 'curb']).toContain(wall.kind)
  }
})

test('classifies upper-left and upper-right faces as full-height back walls', () => {
  const backs = scene.walls.filter(wall => wall.kind === 'back')
  const curbs = scene.walls.filter(wall => wall.kind === 'curb')

  expect(backs.length).toBeGreaterThan(0)
  expect(curbs.length).toBeGreaterThan(0)
  expect(backs.every(wall => wall.face === 'nw' || wall.face === 'ne')).toBe(true)
  expect(curbs.every(wall => wall.face === 'se' || wall.face === 'sw')).toBe(true)
})

test('gives back walls a real rise and curbs a short one, so nothing hides a unit', () => {
  const back = scene.walls.find(wall => wall.kind === 'back')
  const curb = scene.walls.find(wall => wall.kind === 'curb')

  expect(back?.risePx).toBe(42)
  expect(curb?.risePx).toBe(10)
  expect((curb?.risePx ?? 0)).toBeLessThan(metrics.tileHeight)
})

test('slices every placed prop into column strips', () => {
  const totalSlices = world.projection.props.reduce((sum, prop) => sum + prop.width, 0)

  expect(scene.props).toHaveLength(totalSlices)
  expect(scene.props.length).toBeGreaterThanOrEqual(7)
})

test('sorts props back to front', () => {
  const depths = scene.props.map(prop => prop.depth)

  expect([...depths].sort((a, b) => a - b)).toEqual(depths)
})

test('labels rooms but not corridors', () => {
  const labelled = scene.labels.map(label => label.zoneId)

  expect(labelled.length).toBe(world.projection.roomIds.length)

  for (const corridorId of world.projection.corridorIds) {
    expect(labelled).not.toContain(corridorId)
  }
})

test('projects door seams as screen segments', () => {
  expect(scene.seams).toHaveLength(world.projection.doorSeams.length)

  for (const seam of scene.seams) {
    expect(seam.from).not.toEqual(seam.to)
  }
})

test('reports the same viewBox as the projection helper', () => {
  expect(scene.viewBox).toBe(isoViewBox(metrics, world.projection.cols, world.projection.rows))
})

test('is deterministic for the same inputs', () => {
  const again = buildForumIsoScene(world.projection, world.presentationByZone, metrics)

  expect(JSON.stringify(again)).toBe(JSON.stringify(scene))
})

test('anchors every strip of a prop on the whole footprint, not the strip', () => {
  const table = scene.props.filter(prop => prop.type === 'council-table')

  expect(table.length).toBe(8)

  const anchors = new Set(table.map(prop => `${prop.propAnchor.x},${prop.propAnchor.y}`))

  // One shared sprite position for all eight strips.
  expect(anchors.size).toBe(1)
  // ...but eight distinct depths and eight distinct clip bands.
  expect(new Set(table.map(prop => prop.depth)).size).toBe(8)
  expect(new Set(table.map(prop => prop.clip)).size).toBe(8)
})

test('names a sprite file for every placed prop', () => {
  for (const prop of scene.props) {
    expect(prop.spriteFile, prop.type).toMatch(/\.png$/)
    expect(prop.spriteWidth, prop.type).toBeGreaterThan(0)
    expect(prop.spriteHeight, prop.type).toBeGreaterThan(0)
  }
})

test('uses each item signal sprite and labels missing signals unknown', () => {
  const readings = {
    'vesta-hearth': { state: 'lit', title: 'Vesta flame is lit.' },
    album: { state: 'two', title: '2 tasks posted on the album.' },
    'miliarium-aureum': { state: 'stone', title: '2 jobs dispatched today.', display: 'II' }
  }
  const live = buildForumIsoScene(world.projection, world.presentationByZone, metrics, readings)
  const hearth = live.props.find(prop => prop.id === 'vesta-hearth')
  const album = live.props.find(prop => prop.id === 'album')
  expect(hearth?.spriteFile).toBe('vesta-hearth-lit-72x72-v1.png')
  expect(album?.spriteFile).toBe('album-two-48x60-v1.png')
  expect(album?.title).toContain('2 tasks')
  expect(live.props.find(prop => prop.id === 'miliarium-aureum')?.display).toBe('II')

  const unknown = buildForumIsoScene(world.projection, world.presentationByZone, metrics)
  expect(unknown.props.find(prop => prop.id === 'vesta-hearth')?.spriteFile).toBe('vesta-hearth-unknown-72x72-v1.png')
  expect(unknown.props.find(prop => prop.id === 'album')?.title).toContain('unknown')
  expect(unknown.props.find(prop => prop.id === 'acta-diurna')?.spriteFile).toBe('acta-diurna-unknown-48x72-v1.png')
  expect(unknown.props.find(prop => prop.id === 'miliarium-aureum')?.display).toBe('?')
})

test('sweeps each clip band upward as a closed hexagon', () => {
  for (const prop of scene.props) {
    expect(prop.clip.startsWith('M ')).toBe(true)
    expect(prop.clip.endsWith(' Z')).toBe(true)
    expect(prop.clip.match(/L /g)?.length).toBe(5)
  }
})

test('reports an origin that matches its own viewBox', () => {
  // The background must cover the viewBox. Painting it at (-width, -height)
  // puts it in the wrong quadrant entirely and inflates the SVG bounding box.
  expect(scene.viewBox).toBe(`${scene.minX} ${scene.minY} ${scene.width} ${scene.height}`)
  expect(scene.minX).toBeLessThan(0)
  expect(scene.minY).toBe(0)
})

test('contains every drawn floor inside the declared viewBox', () => {
  const numbers = scene.floors.flatMap(floor =>
    [...floor.path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(match => [Number(match[1]), Number(match[2])] as const))

  expect(numbers.length).toBeGreaterThan(0)

  for (const [x, y] of numbers) {
    expect(x).toBeGreaterThanOrEqual(scene.minX)
    expect(x).toBeLessThanOrEqual(scene.minX + scene.width)
    expect(y).toBeGreaterThanOrEqual(scene.minY)
    expect(y).toBeLessThanOrEqual(scene.minY + scene.height)
  }
})
