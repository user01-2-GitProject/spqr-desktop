import { expect, test } from 'vitest'

import { colosseumFloorMaterial } from './ForumIsoStage'

test('selects Colosseum floor art from the visible room identity', () => {
  expect(colosseumFloorMaterial('Harena')).toBe('sand')
  expect(colosseumFloorMaterial('harena-west')).toBe('sand')
  expect(colosseumFloorMaterial('Podium')).toBe('marble')
  expect(colosseumFloorMaterial('Pulvinar')).toBe('marble')
  expect(colosseumFloorMaterial('Hypogeum')).toBe('grating')
  expect(colosseumFloorMaterial('Ambulacrum Occidentale')).toBe('travertine')
})
