import { describe, expect, it } from 'vitest'

import { vineShape } from './vines'

describe('vineShape', () => {
  it('runs from the port to the square and hangs its fruit along the way', () => {
    const { d, leaves, grapes } = vineShape({ x: 0, y: 0 }, { x: 100, y: 200 })

    expect(d).toBe('M0,0 C0,130 100,70 100,200')
    expect(leaves).toHaveLength(3)

    for (const p of [...leaves, grapes]) {
      expect(p.x).toBeGreaterThanOrEqual(0)
      expect(p.x).toBeLessThanOrEqual(100)
      expect(p.y).toBeGreaterThan(0)
      expect(p.y).toBeLessThan(200)
    }

    // The leaves follow the vine downward.
    expect(leaves[0].y).toBeLessThan(leaves[1].y)
    expect(leaves[1].y).toBeLessThan(leaves[2].y)
  })

  it('routes a same-row vine sideways without looping through its tiles', () => {
    expect(vineShape({ x: 160, y: 48 }, { x: 300, y: 48 }).d).toBe('M160,48 C230,48 230,48 300,48')
  })
})
