import { expect, test } from 'vitest'

import { createForumWorld } from './model/forum'

test('projects the Forum palace layout with reachable marked approaches', () => {
  const world = createForumWorld(1)

  expect(world.design.version).toBe(2)
  expect(world.projection.cols).toBeGreaterThan(world.projection.rows)

  for (const route of world.design.navigation.approachRoutes) {
    const approachId = route[0]
    const approachZone = world.zoneIdByDesignId[approachId ?? '']
    const bounds = world.projection.zones[approachZone ?? '']

    expect(bounds).toBeDefined()

    if (!bounds) {continue}

    const approach = world.projection.localToWorld({
      x: Math.floor((bounds.x1 + bounds.x2) / 2),
      y: Math.floor((bounds.y1 + bounds.y2) / 2)
    })

    expect(world.projection.findPath(approach, world.spawn)).not.toBeNull()
  }
})

test('rejects level geometry with undeclared room connections', () => {
  const world = createForumWorld(1)
  const level = structuredClone(world.design)
  level.connections = level.connections.filter(([from, to]) => !(from === 'north-gate' && to === 'curia'))

  expect(() => createForumWorld(1, level)).toThrow(/undeclared connection/)
})

test('rejects corridors and doorway landings narrower than the authored clearances', () => {
  const world = createForumWorld(1)
  const narrowCorridor = structuredClone(world.design)
  const approach = narrowCorridor.corridors.find(corridor => corridor.id === 'west-approach')

  if (approach) {
    approach.rect[3] = 3
  }

  expect(() => createForumWorld(1, narrowCorridor)).toThrow(/corridor is narrower/)

  const narrowLanding = structuredClone(world.design)
  const garden = narrowLanding.rooms.find(room => room.id === 'west-garden')

  if (garden) {
    garden.rect[3] = 3
  }

  expect(() => createForumWorld(1, narrowLanding)).toThrow(/doorway landing is narrower/)
})
