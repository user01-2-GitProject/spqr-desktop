import { expect, test } from 'vitest'

import { createForumWorld } from '../model/forum'
import { buildForumIsoScene } from './forum-iso-scene'
import { colosseumArchitecture, colosseumFloorMaterial } from './ForumIsoStage'
import { createIsoMetrics } from './iso'

test('selects Colosseum floor art from the visible room identity', () => {
  expect(colosseumFloorMaterial('Harena')).toBe('sand')
  expect(colosseumFloorMaterial('harena-west')).toBe('sand')
  expect(colosseumFloorMaterial('Podium')).toBe('marble')
  expect(colosseumFloorMaterial('Pulvinar')).toBe('marble')
  expect(colosseumFloorMaterial('Hypogeum')).toBe('grating')
  expect(colosseumFloorMaterial('Ambulacrum Occidentale')).toBe('travertine')
})

test('wraps the Harena in an oval cavea without changing station geometry', () => {
  const world = createForumWorld(1)
  const scene = buildForumIsoScene(world.projection, world.presentationByZone, createIsoMetrics({ tileSize: 12 }))
  const architecture = colosseumArchitecture(scene, world.presentationByZone)

  expect(architecture).not.toBeNull()
  expect(architecture?.cavea.rx).toBeGreaterThan(architecture?.arena.rx ?? Infinity)
  expect(architecture?.cavea.ry).toBeGreaterThan(architecture?.arena.ry ?? Infinity)
  expect(architecture?.arcadePoints).toHaveLength(9)
  expect(architecture?.mastPoints).toHaveLength(5)
  expect(world.station).toEqual(createForumWorld(1).station)
})
