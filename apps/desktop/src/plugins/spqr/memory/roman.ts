// Copy of ../bridge/roman.ts: plugin folders can't import across each other (eslint no-restricted-imports).
/** SPQR shows every number as a Roman numeral. Zero has no numeral, so it reads as "N" (nulla). */
const ROMAN: [number, string][] = [
  [1000, 'M'],
  [900, 'CM'],
  [500, 'D'],
  [400, 'CD'],
  [100, 'C'],
  [90, 'XC'],
  [50, 'L'],
  [40, 'XL'],
  [10, 'X'],
  [9, 'IX'],
  [5, 'V'],
  [4, 'IV'],
  [1, 'I']
]

export function roman(n: number): string {
  if (n < 1) {return 'N'}

  let out = ''
  let rest = Math.max(0, Math.floor(n))

  for (const [value, glyph] of ROMAN) {
    while (rest >= value) {
      out += glyph
      rest -= value
    }
  }

  return out
}
