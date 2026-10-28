import { describe, expect, it } from 'vitest'

import { roman } from './roman'

describe('roman', () => {
  it.each([
    [0, 'N'],
    [1, 'I'],
    [4, 'IV'],
    [9, 'IX'],
    [14, 'XIV'],
    [40, 'XL'],
    [1994, 'MCMXCIV'],
    [3999, 'MMMCMXCIX']
  ])('%i → %s', (n, expected) => {
    expect(roman(n)).toBe(expected)
  })
})
