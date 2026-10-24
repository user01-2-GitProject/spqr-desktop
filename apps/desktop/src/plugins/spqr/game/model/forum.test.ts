import { expect, test } from 'vitest'

import { createForumWorld } from './forum'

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
