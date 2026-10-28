import { describe, expect, it } from 'vitest'

import { roman } from './roman'

// memory/roman.ts is a deliberate copy of bridge/roman.ts (plugin folders can't import
// across each other). Same cases as bridge/roman.test.ts, so the copies can't drift.
describe('memory roman', () => {
  it('writes numerals, with N for nothing', () => {
    expect([0, -3, 1, 4, 9, 14, 40, 90, 400, 1994, 2026, 3999].map(roman)).toEqual([
      'N', 'N', 'I', 'IV', 'IX', 'XIV', 'XL', 'XC', 'CD', 'MCMXCIV', 'MMXXVI', 'MMMCMXCIX'
    ])
  })

  it('drops the fraction', () => {
    expect(roman(2.7)).toBe('II')
  })
})
