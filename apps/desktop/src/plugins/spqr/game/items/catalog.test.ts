import { expect, test } from 'vitest'

import forumLevel from '../design/colosseum-level-v3.json'
import { FORUM_ITEMS, forumItemTypes, itemFor, itemsForRole } from './catalog'

type AuthoredProp = { id: string; type: string; rect: [number, number, number, number]; blocksMovement: boolean }

const authored = (forumLevel as unknown as { props: AuthoredProp[] }).props

test('defines every prop type the authored level actually places', () => {
  const authoredTypes = [...new Set(authored.map(prop => prop.type))].sort()

  expect(authoredTypes).toEqual(forumItemTypes().sort())
})

test('catalogs the authored prop instances and their distinct types', () => {
  expect(authored).toHaveLength(17)
  expect(forumItemTypes()).toHaveLength(16)
  expect(authored.filter(prop => prop.type === 'fountain')).toHaveLength(2)
})

test('matches the authored footprint and collision of every placed prop', () => {
  for (const prop of authored) {
    const item = itemFor(prop.type)

    expect(item, prop.type).toBeDefined()

    if (!item) {continue}

    expect(item.width, `${prop.id} width`).toBe(prop.rect[2])
    expect(item.height, `${prop.id} height`).toBe(prop.rect[3])
    expect(item.blocksMovement, `${prop.id} collision`).toBe(prop.blocksMovement)
  }
})

test('keeps every sprite canvas consistent with the isometric footprint', () => {
  for (const item of Object.values(FORUM_ITEMS)) {
    const projectedWidth = (item.width + item.height) * 12
    const groundHeight = (item.width + item.height) * 6

    expect(item.sprite.width, `${item.type} canvas width`).toBe(projectedWidth)
    expect(item.sprite.groundHeight, `${item.type} ground height`).toBe(groundHeight)
    expect(item.sprite.height, `${item.type} canvas height`).toBe(groundHeight + item.sprite.risePx)
  }
})

test('anchors every sprite on its southern lattice corner, padding only above', () => {
  for (const item of Object.values(FORUM_ITEMS)) {
    expect(item.sprite.anchorX, `${item.type} anchorX`).toBe(item.width * 12)
    expect(item.sprite.anchorY, `${item.type} anchorY`).toBe(item.sprite.height - 1)
    expect(item.sprite.risePx, `${item.type} rise`).toBeGreaterThan(0)
  }
})

test('only a square footprint anchors at the canvas centre', () => {
  // The trap: "bottom-centre" is true for the 3x3 plinth and the 2x2 fountain
  // and false for every table, whose southern corner sits right of centre.
  for (const item of Object.values(FORUM_ITEMS)) {
    const centred = item.sprite.anchorX === item.sprite.width / 2

    expect(centred, item.type).toBe(item.width === item.height)
  }
})

test('places the anchor so the sprite covers its own footprint', () => {
  // Left edge of the canvas must land on the footprint's western corner.
  for (const item of Object.values(FORUM_ITEMS)) {
    const southernCornerX = (item.width - item.height) * 12
    const westernCornerX = -item.height * 12

    expect(southernCornerX - item.sprite.anchorX, item.type).toBe(westernCornerX)
  }
})

test('gives every item an activity role, so nothing is pure decoration', () => {
  for (const item of Object.values(FORUM_ITEMS)) {
    expect(item.activityRole, item.type).toBeTruthy()
    expect(item.historicalNote.length, item.type).toBeGreaterThan(0)
  }
})

test('binds each working role to exactly one fixture', () => {
  expect(itemsForRole('records').map(item => item.type)).toEqual(['scroll-shelves'])
  expect(itemsForRole('dispatch').map(item => item.type)).toEqual(['command-table'])
  expect(itemsForRole('deliberation').map(item => item.type)).toEqual(['council-table'])
  expect(itemsForRole('assembly').map(item => item.type)).toEqual(['assembly-table'])
})

test('uses the plinth for signalling and the fountain for idling', () => {
  expect(itemsForRole('signal').map(item => item.type)).toEqual(['statue-plinth', 'vesta-hearth', 'album', 'clepsydra', 'rostra', 'signa', 'miliarium-aureum', 'signaculum', 'capsae', 'urna', 'acta-diurna'])
  expect(itemsForRole('idle').map(item => item.type)).toEqual(['fountain'])
})

test('returns null for a type the level does not place', () => {
  expect(itemFor('triumphal-arch')).toBeNull()
})

test('names the sprite file without importing it, so art can land one at a time', () => {
  for (const item of Object.values(FORUM_ITEMS)) {
    expect(item.sprite.file).toMatch(/^[a-z0-9-]+-\d+x\d+-v\d+\.png$/)
    expect(item.sprite.file).toContain(`${item.sprite.width}x${item.sprite.height}`)
  }
})
