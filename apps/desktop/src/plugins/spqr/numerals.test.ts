import { describe, expect, it } from 'vitest'

import { romanizeText } from './numerals'

describe('romanizeText', () => {
  it.each([
    ['52m ago', 'LIIm ago'],
    ['3 sessions', 'III sessions'],
    ['45%', 'XLV%'],
    ['Task 12 of 40', 'Task XII of XL'],
    ['0 results', 'N results'],
    ['2026', 'MMXXVI']
  ])('converts %s', (input, expected) => {
    expect(romanizeText(input)).toBe(expected)
  })

  it.each(['v0.22.2', '1.5', '16:30', 'abc123', 'file2.ts', '#42', '10000', '007', '2026-10-22', 'a/3/b', 'v0.22.2+2993'])(
    'keeps %s',
    input => {
      expect(romanizeText(input)).toBe(input)
    }
  )
})
