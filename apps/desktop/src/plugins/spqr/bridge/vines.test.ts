import { describe, expect, it } from 'vitest'

import { dropVine, vineShape } from './vines'

describe('dropVine', () => {
  it('a new vine from the throne joins the end of the line', () => {
    expect(dropVine(['a', 'b'], null, 'c')).toEqual(['a', 'b', 'c'])
    expect(dropVine([], null, 'a')).toEqual(['a'])
  })

  it('a new vine onto a square that already has one changes nothing', () => {
    expect(dropVine(['a', 'b'], null, 'b')).toEqual(['a', 'b'])
  })

  it('dropping a new vine on empty ground changes nothing', () => {
    expect(dropVine(['a'], null, null)).toEqual(['a'])
  })

  it('a moved vine keeps its place in the order', () => {
    expect(dropVine(['a', 'b', 'c'], 'b', 'd')).toEqual(['a', 'd', 'c'])
  })

  it('a lifted vine put back on its own square stays where it was', () => {
    expect(dropVine(['a', 'b'], 'a', 'a')).toEqual(['a', 'b'])
  })

  it('a lifted vine dropped on empty ground is cut', () => {
    expect(dropVine(['a', 'b'], 'a', null)).toEqual(['b'])
  })

  it('the newest vine takes an occupied square, keeping its own place in line', () => {
    expect(dropVine(['a', 'b'], 'a', 'b')).toEqual(['b'])
    expect(dropVine(['a', 'b', 'c'], 'a', 'c')).toEqual(['c', 'b'])
    expect(dropVine(['a', 'b', 'c'], 'c', 'a')).toEqual(['b', 'a'])
  })

  it('never mutates the body it was given', () => {
    const body = ['a', 'b']

    dropVine(body, 'a', 'c')
    expect(body).toEqual(['a', 'b'])
  })
})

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
})
