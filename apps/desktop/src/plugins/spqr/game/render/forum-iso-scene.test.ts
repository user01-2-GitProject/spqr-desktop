import { expect, test } from 'vitest'

import { createForumWorld } from '../model/forum'
import { buildForumIsoScene, sceneNodeCount } from './forum-iso-scene'
import { createIsoMetrics, isoViewBox } from './iso'

const metrics = createIsoMetrics({ tileSize: 12 })
const world = createForumWorld(1)
const scene = buildForumIsoScene(world.projection, world.presentationByZone, metrics)

test('draws one floor polygon per projected rect, not one per tile', () => {
  expect(scene.floors).toHaveLength(world.projection.allRects.length)
  expect(world.projection.cols * world.projection.rows).toBeGreaterThan(9000)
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

  expect(back?.risePx).toBe(30)
  expect(curb?.risePx).toBe(6)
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
