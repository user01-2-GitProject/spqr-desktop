import { expect, test } from 'vitest'

import { createForumWorld } from './model/forum'

test('projects the Colosseum layout with reachable marked approaches', () => {
  const world = createForumWorld(1)

  expect(world.design.version).toBe(3)
  expect(world.design.name).toBe('The Colosseum')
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
  level.connections = level.connections.filter(([from, to]) => !(from === 'basilica' && to === 'north-gate'))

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
  narrowLanding.props = []

  expect(() => createForumWorld(1, narrowLanding)).toThrow(/doorway landing is narrower/)
})

test('projects authored prop footprints into blocked movement tiles', () => {
  const world = createForumWorld(1)

  for (const prop of world.projection.props.filter(item => item.blocksMovement)) {
    for (let y = prop.y; y < prop.y + prop.height; y++) {
      for (let x = prop.x; x < prop.x + prop.width; x++) {
        expect(world.projection.isWalkable({ x, y })).toBe(false)
      }
    }
  }

  const route = world.projection.findPath(world.spawn, { x: -2, y: -3 })

  expect(route).not.toBeNull()
  expect(route?.every(point => world.projection.isWalkable(world.projection.worldToLocal(point)))).toBe(true)
})

test('blocks room chamfers while keeping corridor chamfers walkable', () => {
  const world = createForumWorld(1)
  const roomChamfer = world.projection.chamfers.find(chamfer => chamfer.zoneId === world.zoneIdByDesignId.basilica)
  const corridorChamfer = world.projection.chamfers.find(chamfer => chamfer.zoneId === world.zoneIdByDesignId['south-cavea-cap'])

  expect(roomChamfer).toBeTruthy()
  expect(corridorChamfer).toBeTruthy()

  if (roomChamfer && corridorChamfer) {
    expect(world.projection.isWalkable(roomChamfer.point)).toBe(false)
    expect(world.projection.isWalkable(corridorChamfer.point)).toBe(true)
  }
})

test('keeps nonblocking props walkable and rejects props outside one floor zone', () => {
  const world = createForumWorld(1)
  const decorativeProp = structuredClone(world.design)
  const prop = decorativeProp.props.find(item => item.id === 'west-fountain')

  if (prop) {prop.blocksMovement = false}

  const decorativeWorld = createForumWorld(1, decorativeProp)
  const local = decorativeWorld.projection.worldToLocal({ x: -44, y: -12 })

  expect(decorativeWorld.projection.props.find(item => item.id === 'west-fountain')?.blocksMovement).toBe(false)
  expect(decorativeWorld.projection.isWalkable(local)).toBe(true)

  const outsideFloor = structuredClone(world.design)
  const outside = outsideFloor.props.find(item => item.id === 'west-fountain')

  if (outside) {outside.rect = [-90, -90, 1, 1]}

  expect(() => createForumWorld(1, outsideFloor)).toThrow(/extends beyond one floor zone/)
})
