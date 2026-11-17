import { expect, test } from 'vitest'

import { FORUM_ITEMS } from '../items/catalog'
import { availablePropSprites, propSpriteUrl } from './sprites'

test('resolves every prop sprite used by the item catalog', () => {
  const expected = Object.values(FORUM_ITEMS).flatMap(item =>
    item.stateSprites ? Object.values(item.stateSprites) : [item.sprite.file]
  ).sort()

  expect(availablePropSprites()).toEqual(expect.arrayContaining(expected))

  for (const file of expected) {
    expect(propSpriteUrl(file), file).toContain('/colosseum-v3/props/')
  }
})
