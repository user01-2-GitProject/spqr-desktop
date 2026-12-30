import { describe, expect, it } from 'vitest'

import { anchoredRect, clampFloatingRect, defaultSpqrRects, FLOATING_GRID, floatingPx, moveFloatingRect, reflowRect, resizeFloatingRect } from './floating-rect'

const viewport = { width: 1440, height: 900, top: 34 }
const size = { width: 240, height: 180 }

describe('anchoredRect', () => {
  it('spawns in the named corner, inset by the margin', () => {
    expect(anchoredRect('top-right', size, viewport)).toMatchObject({ x: 1188, y: 46 })
    expect(anchoredRect('top-left', size, viewport)).toMatchObject({ x: 12, y: 46 })
    expect(anchoredRect('bottom-right', size, viewport)).toMatchObject({ x: 1188, y: 708 })
    expect(anchoredRect('bottom-left', size, viewport)).toMatchObject({ x: 12, y: 708 })
  })

  it('never spawns over the reserved top chrome', () => {
    for (const anchor of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      expect(anchoredRect(anchor, size, { width: 320, height: 120, top: 34 }).y).toBeGreaterThanOrEqual(34)
    }
  })
})

describe('clampFloatingRect', () => {
  it('keeps a grabbable sliver on screen at either horizontal edge', () => {
    expect(clampFloatingRect({ ...size, x: 5000, y: 100 }, viewport).x).toBe(1392)
    expect(clampFloatingRect({ ...size, x: -5000, y: 100 }, viewport).x).toBe(-192)
  })

  it('hard-bounds the top so the drag handle is always reachable', () => {
    expect(clampFloatingRect({ ...size, x: 100, y: -500 }, viewport).y).toBe(34)
    expect(clampFloatingRect({ ...size, x: 100, y: 5000 }, viewport).y).toBe(852)
  })

  it('pins to the top-left rather than inverting when larger than the viewport', () => {
    const tiny = { width: 200, height: 100, top: 34 }
    const rect = clampFloatingRect({ x: 0, y: 0, width: 400, height: 400 }, tiny)

    expect(rect.x).toBeLessThanOrEqual(tiny.width)
    expect(rect.y).toBe(34)
  })

  it('leaves an in-bounds rect untouched', () => {
    const rect = { ...size, x: 400, y: 200 }

    expect(clampFloatingRect(rect, viewport)).toEqual(rect)
  })
})

describe('reflowRect', () => {
  const shrunk = { width: 1000, height: 700, top: 34 }

  it('rides the right edge when right-anchored', () => {
    const start = anchoredRect('top-right', size, viewport)

    expect(reflowRect(start, 'top-right', viewport, shrunk).x).toBe(748)
  })

  it('rides the bottom edge when bottom-anchored', () => {
    const start = anchoredRect('bottom-left', size, viewport)

    expect(reflowRect(start, 'bottom-left', viewport, shrunk).y).toBe(508)
  })

  it('holds position when left/top-anchored, but still clamps into view', () => {
    const start = { ...size, x: 40, y: 60 }

    expect(reflowRect(start, 'top-left', viewport, shrunk)).toMatchObject({ x: 40, y: 60 })
    expect(reflowRect({ ...size, x: 1300, y: 60 }, 'top-left', viewport, shrunk).x).toBe(952)
  })

  it('is identity for an in-bounds rect when the viewport did not change', () => {
    const rect = { ...size, x: 300, y: 300 }

    expect(reflowRect(rect, 'top-right', viewport, viewport)).toEqual(rect)
  })
})

describe('floatingPx', () => {
  it('accepts authored px strings and raw numbers, falling back otherwise', () => {
    expect(floatingPx('216px', 240)).toBe(216)
    expect(floatingPx(300, 240)).toBe(300)
    expect(floatingPx(undefined, 240)).toBe(240)
    expect(floatingPx('auto', 240)).toBe(240)
    expect(floatingPx(Number.NaN, 240)).toBe(240)
  })
})

describe('centered floating geometry', () => {
  it('centers an authored window inside usable chrome', () => {
    expect(anchoredRect('center', { width: 720, height: 560 }, { width: 1280, height: 720, top: 34, bottom: 20 }))
      .toEqual({ x: 280, y: 87, width: 720, height: 560 })
  })
})

describe('SPQR snapped window geometry', () => {
  const viewport = { width: 1280, height: 720, top: 34, bottom: 20 }
  const base = { x: 101, y: 101, width: 300, height: 200 }

  it('snaps moves to the grid, other windows, and viewport edges with window edges winning', () => {
    expect(moveFloatingRect(base, 2, 2, viewport, [], true).x % FLOATING_GRID).toBe(0)
    expect(moveFloatingRect(base, 5, 0, viewport, [{ x: 408, y: 90, width: 200, height: 200 }], true).x).toBe(108)
    expect(moveFloatingRect(base, -99, -80, viewport, [], true)).toMatchObject({ x: 0, y: 34 })
    expect(moveFloatingRect(base, 3, 3, viewport, [], false)).toMatchObject({ x: 104, y: 104 })
  })

  it.each([
    [['n'], 0, 40], [['s'], 0, 40], [['w'], 40, 0], [['e'], 40, 0],
    [['n', 'w'], 40, 40], [['n', 'e'], 40, 40], [['s', 'w'], 40, 40], [['s', 'e'], 40, 40]
  ] as const)('resizes from %s while honoring minimums', (edgeList, dx, dy) => {
    const rect = resizeFloatingRect(base, new Set(edgeList), dx, dy, { width: 280, height: 180 }, viewport, [], false)
    expect(rect.width).toBeGreaterThanOrEqual(280)
    expect(rect.height).toBeGreaterThanOrEqual(180)
  })

  it.each([[1920, 1080], [1280, 720], [900, 700]])('tiles the default %ix%i viewport without overlap, in columns that touch', (width, height) => {
    const ids = ['sessions', 'spqr:rooms', 'spqr:command', 'workspace', 'spqr:everyone', 'spqr:forum', 'files', 'spqr:chats']
    const rects = Object.values(defaultSpqrRects(ids, { width, height, top: 34, bottom: 20 }))

    for (let a = 0; a < rects.length; a++) {for (let b = a + 1; b < rects.length; b++) {
      const x = Math.min(rects[a]!.x + rects[a]!.width, rects[b]!.x + rects[b]!.width) - Math.max(rects[a]!.x, rects[b]!.x)
      const y = Math.min(rects[a]!.y + rects[a]!.height, rects[b]!.y + rects[b]!.height) - Math.max(rects[a]!.y, rects[b]!.y)
      expect(x > 0 && y > 0).toBe(false)
    }}

    const starts = [...new Set(rects.map(rect => rect.x))].sort((a, b) => a - b)
    expect(starts[0]).toBe(0)
    starts.slice(1).forEach(start => expect(rects.some(rect => rect.x + rect.width === start)).toBe(true))
    expect(Math.max(...rects.map(rect => rect.x + rect.width))).toBe(width)
    expect(Math.max(...rects.map(rect => rect.y + rect.height))).toBeLessThanOrEqual(height - 20)
  })

  // Jimmy (2026-12-29): "the windows dont need to expand past their natural size".
  it('opens no window past the size its content needs, however big the screen', () => {
    const ids = ['sessions', 'spqr:rooms', 'spqr:command', 'workspace', 'spqr:everyone', 'spqr:forum', 'spqr:preview', 'files', 'spqr:chats', 'spqr:feynman', 'spqr:bridge', 'spqr:settings']
    const big = defaultSpqrRects(ids, { width: 2560, height: 1440, top: 34, bottom: 20 })
    const huge = defaultSpqrRects(ids, { width: 5120, height: 2880, top: 34, bottom: 20 })

    ids.forEach(id => {
      expect(huge[id]!.width).toBeLessThanOrEqual(1232)
      expect(huge[id]!.height).toBeLessThanOrEqual(960)
      expect(big[id]!.height).toBeLessThanOrEqual(huge[id]!.height)
    })
    expect(huge.files!.height).toBeLessThan(500)
    expect(huge['spqr:rooms']!.y).toBe(huge.sessions!.y + huge.sessions!.height)
  })

  it('gives the height a short window leaves over to the ones below it that need it', () => {
    const rects = defaultSpqrRects(['sessions', 'spqr:rooms', 'spqr:command'], { width: 1920, height: 1080, top: 34, bottom: 20 })

    expect(rects['spqr:rooms']!.height).toBeGreaterThan(1026 * .2)
    expect(rects['spqr:command']!.y + rects['spqr:command']!.height).toBe(1060)
  })

  it('clamps moving resize edges without moving the fixed edges', () => {
    const rect = resizeFloatingRect(
      { x: 0, y: 100, width: 200, height: 200 },
      new Set(['n', 'w'] as const),
      -50,
      -500,
      { width: 160, height: 120 },
      { width: 1920, height: 1080, top: 34, bottom: 20 },
      [],
      false
    )

    expect(rect).toEqual({ x: 0, y: 34, width: 200, height: 266 })
  })

  it('opens an extra chat over the chat window, clear of the projects', () => {
    const rects = defaultSpqrRects(['sessions', 'workspace', 'session-tile:a'], { width: 1600, height: 1000, top: 34, bottom: 20 })

    expect(rects['session-tile:a']).toEqual(rects.workspace)
  })

  it('gives the projects window the most room in its column, and a readable width in a narrow app', () => {
    const rects = defaultSpqrRects(['sessions', 'spqr:rooms', 'spqr:command', 'workspace'], { width: 900, height: 700, top: 34, bottom: 20 })

    expect(rects.sessions!.width).toBeGreaterThanOrEqual(200)
    expect(rects.sessions!.height).toBeGreaterThan(rects['spqr:rooms']!.height)
    expect(rects.sessions!.height).toBeGreaterThan(rects['spqr:command']!.height)
  })

  it('opens the Atrium beside the chat, never over it', () => {
    const rects = defaultSpqrRects(['workspace', 'spqr:forum', 'spqr:atrium'], { height: 1000, top: 34, width: 1600 })

    expect(rects['spqr:atrium']!.x).toBe(rects.workspace!.x + rects.workspace!.width)
    expect(rects['spqr:atrium']!.width).toBeLessThanOrEqual(640)
    expect(rects['spqr:atrium']!.height).toBe(960)
  })

  it('opens the Preview beside the chat, in the place of the Colosseum', () => {
    const rects = defaultSpqrRects(['sessions', 'workspace', 'spqr:forum', 'spqr:preview'], { height: 1000, top: 34, width: 1600 })

    expect(rects['spqr:preview']).toEqual(rects['spqr:forum'])
    expect(rects['spqr:preview']!.x).toBe(rects.workspace!.x + rects.workspace!.width)
  })

  it('gives the Colosseum the largest default cell, no taller than its map needs', () => {
    const rects = defaultSpqrRects(['sessions', 'spqr:forum', 'workspace', 'files'], viewport)

    expect(rects['spqr:forum']!.height).toBeLessThan(viewport.height - viewport.top - 20)
    expect(rects['spqr:forum']!.height).toBeGreaterThan(rects['spqr:forum']!.width * .8)
    expect(rects['spqr:forum']!.width).toBeGreaterThan(rects.workspace!.width)
    expect(rects['spqr:forum']!.width).toBeGreaterThan(rects.files!.width)
  })

  it.each([1366, 1030])('uses exact usable outer bounds at %ipx', width => {
    const viewport = { width, height: 720, top: 34, bottom: 20 }
    const ids = ['sessions', 'spqr:rooms', 'spqr:command', 'workspace', 'spqr:everyone', 'spqr:forum', 'files', 'spqr:chats']
    const rects = Object.values(defaultSpqrRects(ids, viewport))

    expect(Math.min(...rects.map(rect => rect.x))).toBe(0)
    expect(Math.max(...rects.map(rect => rect.x + rect.width))).toBe(width)
    expect(Math.min(...rects.map(rect => rect.y))).toBe(viewport.top)
    expect(Math.max(...rects.map(rect => rect.y + rect.height))).toBe(viewport.height - viewport.bottom)
  })

  // Jimmy (2026-11-19): a window must not grow into the space of windows that
  // are hidden; every other window keeps exactly its default place.
  it.each([
    ['sessions'],
    ['spqr:rooms'],
    ['spqr:command'],
    ['workspace'],
    ['spqr:everyone'],
    ['spqr:forum']
  ])('keeps every other window where it was when %s is hidden', missing => {
    const all = ['sessions', 'spqr:rooms', 'spqr:command', 'workspace', 'spqr:everyone', 'spqr:forum', 'files', 'spqr:chats']
    const viewport = { width: 1920, height: 1054, top: 34, bottom: 20 }
    const full = defaultSpqrRects(all, viewport)
    const without = defaultSpqrRects(all.filter(id => id !== missing), viewport)

    expect(without[missing]).toBeUndefined()
    all.filter(id => id !== missing).forEach(id => expect(without[id]).toEqual(full[id]))
  })

  it('stacks Files over the Library and the Feynman terminal in one exact column', () => {
    const viewport = { width: 1920, height: 1080, top: 34, bottom: 20 }
    const rects = defaultSpqrRects(['sessions', 'workspace', 'files', 'spqr:chats', 'spqr:feynman'], viewport)
    const files = rects.files!
    const library = rects['spqr:chats']!
    const feynman = rects['spqr:feynman']!

    // One column: the two windows share the Files column's edges.
    for (const rect of [library, feynman]) {
      expect(rect.x).toBe(files.x)
      expect(rect.width).toBe(files.width)
    }

    // Files on top, Library beneath it, terminal at the bottom: no gaps, no
    // overlaps, and the column still ends at the usable edge.
    expect(files.y).toBe(viewport.top)
    expect(library.y).toBe(files.y + files.height)
    expect(feynman.y).toBe(library.y + library.height)
    expect(feynman.y + feynman.height).toBe(viewport.height - viewport.bottom)
    expect(Math.abs(library.height - feynman.height)).toBeLessThanOrEqual(FLOATING_GRID)
  })

  it.each([
    ['the Library alone', ['spqr:chats']],
    ['the terminal alone', ['spqr:feynman']],
    ['both', ['spqr:chats', 'spqr:feynman']]
  ])('still tiles the far-right column with %s', (_label, rightSide) => {
    const viewport = { width: 1280, height: 720, top: 34, bottom: 20 }
    const ids = ['sessions', 'workspace', 'files', ...rightSide]
    const placed = defaultSpqrRects(ids, viewport)
    const rects = ['files', ...rightSide].map(id => placed[id]!)
    const area = rects.reduce((sum, rect) => sum + rect.width * rect.height, 0)
    const minX = Math.min(...rects.map(rect => rect.x))
    const maxX = Math.max(...rects.map(rect => rect.x + rect.width))
    const minY = Math.min(...rects.map(rect => rect.y))
    const maxY = Math.max(...rects.map(rect => rect.y + rect.height))

    expect(area).toBe((maxX - minX) * (maxY - minY))
  })

  it.each([[1920, 1054], [1280, 720]])('opens the Bridge console centred over the tile at %ix%i without disturbing it', (width, height) => {
    const viewport = { width, height, top: 34, bottom: 20 }
    const tile = ['sessions', 'spqr:rooms', 'spqr:command', 'workspace', 'spqr:everyone', 'spqr:forum', 'files', 'spqr:chats']
    const without = defaultSpqrRects(tile, viewport)
    const withBridge = defaultSpqrRects([...tile, 'spqr:bridge'], viewport)
    const bridge = withBridge['spqr:bridge']!

    // The tile itself is unchanged: Bridge is an overlay, not a cell.
    tile.forEach(id => expect(withBridge[id]).toEqual(without[id]))
    expect(bridge.width).toBeGreaterThanOrEqual(Math.min(640, width / 2))
    expect(bridge.y).toBeGreaterThanOrEqual(viewport.top)
    expect(bridge.y + bridge.height).toBeLessThanOrEqual(height - viewport.bottom)
    expect(Math.abs(bridge.x + bridge.width / 2 - width / 2)).toBeLessThanOrEqual(8)
  })
})
