/**
 * Floating-pane geometry — pure, so the clamping/anchoring rules are testable
 * without a DOM.
 *
 * A floating pane is NOT a track in the layout tree: it never takes width from
 * a zone. It's a fixed-position card the tree renders above itself. Its whole
 * contract is "stay a sane rect inside the viewport", which is this module.
 */

/** Corner a floating pane spawns from (and re-anchors to on reset). */
export type FloatingAnchor = 'bottom-left' | 'bottom-right' | 'center' | 'top-left' | 'top-right'

export interface FloatingRect {
  x: number
  y: number
  width: number
  height: number
}

export interface FloatingViewport {
  width: number
  height: number
  /** Chrome reserved at the top (the 34px titlebar) — panes never cover it. */
  top: number
  /** Chrome reserved at the bottom (statusbar). */
  bottom?: number
}

export interface FloatingStoredRect extends FloatingRect {
  collapsed?: boolean
  z: number
}

export type ResizeEdge = 'e' | 'n' | 's' | 'w'

export const FLOATING_GRID = 8
export const FLOATING_SNAP_THRESHOLD = 10

/** Keep this much of the card on screen when clamping, so it stays grabbable. */
const MIN_VISIBLE = 48

/** Gap between a spawned pane and the viewport edge it anchors to. */
export const FLOATING_MARGIN = 12

/** The one non-tiling placement — see renderer/floating-panes.tsx. */
export const FLOATING_PLACEMENT = 'floating'

export const clamp = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, lo), hi)

/**
 * Clamp a rect into the viewport. Horizontal keeps `MIN_VISIBLE` px on screen
 * from either edge (a card can hang off the right, never vanish); vertical is
 * hard-bounded by the reserved chrome so the drag handle is always reachable.
 *
 * Both axes clamp `lo` before `hi`, so a card wider/taller than the viewport
 * pins to the top-left rather than inverting.
 */
export function clampFloatingRect(rect: FloatingRect, viewport: FloatingViewport): FloatingRect {
  const maxX = Math.max(MIN_VISIBLE - rect.width, viewport.width - MIN_VISIBLE)
  const maxY = Math.max(viewport.top, viewport.height - MIN_VISIBLE)

  return {
    ...rect,
    x: clamp(rect.x, Math.min(MIN_VISIBLE - rect.width, maxX), maxX),
    y: clamp(rect.y, viewport.top, maxY)
  }
}

/** Spawn position for an anchor — the corner, inset by `FLOATING_MARGIN`. */
export function anchoredRect(
  anchor: FloatingAnchor,
  size: { width: number; height: number },
  viewport: FloatingViewport
): FloatingRect {
  if (anchor === 'center') {
    return clampFloatingRect({
      ...size,
      x: (viewport.width - size.width) / 2,
      y: viewport.top + (viewport.height - viewport.top - (viewport.bottom ?? 0) - size.height) / 2
    }, viewport)
  }

  const right = anchor === 'bottom-right' || anchor === 'top-right'
  const bottom = anchor === 'bottom-left' || anchor === 'bottom-right'

  const rect = {
    ...size,
    x: right ? viewport.width - size.width - FLOATING_MARGIN : FLOATING_MARGIN,
    y: bottom ? viewport.height - size.height - FLOATING_MARGIN : viewport.top + FLOATING_MARGIN
  }

  return clampFloatingRect(rect, viewport)
}

/**
 * Re-clamp on viewport resize. A pane anchored to a right/bottom edge TRACKS
 * that edge (shrinking the window keeps it in the corner) instead of being
 * dragged inward only when it would fall off — matching how the pet and every
 * OS HUD behave.
 */
export function reflowRect(
  rect: FloatingRect,
  anchor: FloatingAnchor,
  previous: FloatingViewport,
  next: FloatingViewport
): FloatingRect {
  const right = anchor === 'bottom-right' || anchor === 'top-right'
  const bottom = anchor === 'bottom-left' || anchor === 'bottom-right'

  return clampFloatingRect(
    {
      ...rect,
      x: right ? rect.x + (next.width - previous.width) : rect.x,
      y: bottom ? rect.y + (next.height - previous.height) : rect.y
    },
    next
  )
}

/** Parse an authored CSS px length (`'216px'`, `216`) with a fallback. */
export function floatingPx(value: number | string | undefined, fallback: number): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback
  }

  const parsed = Number.parseFloat(value ?? '')

  return Number.isFinite(parsed) ? parsed : fallback
}

const usableBottom = (viewport: FloatingViewport) => viewport.height - (viewport.bottom ?? 0)
const nearest = (value: number, candidates: readonly number[], threshold: number): number | null => {
  let hit: number | null = null
  let distance = threshold + 1

  for (const candidate of candidates) {
    const next = Math.abs(candidate - value)

    if (next < distance) {
      hit = candidate
      distance = next
    }
  }

  return distance <= threshold ? hit : null
}

const axisEdges = (rects: readonly FloatingRect[], axis: 'x' | 'y'): number[] => rects.flatMap(rect =>
  axis === 'x' ? [rect.x, rect.x + rect.width] : [rect.y, rect.y + rect.height]
)

/** A complete window stays inside usable chrome bounds after resize/reflow. */
export function clampWindowRect(rect: FloatingRect, viewport: FloatingViewport): FloatingRect {
  const width = Math.min(rect.width, viewport.width)
  const height = Math.min(rect.height, usableBottom(viewport) - viewport.top)

  return {
    x: clamp(rect.x, 0, Math.max(0, viewport.width - width)),
    y: clamp(rect.y, viewport.top, Math.max(viewport.top, usableBottom(viewport) - height)),
    width,
    height
  }
}

/** Move with window/viewport edges taking priority over the fixed grid. */
export function moveFloatingRect(
  rect: FloatingRect,
  dx: number,
  dy: number,
  viewport: FloatingViewport,
  others: readonly FloatingRect[],
  snapping = true
): FloatingRect {
  let next = clampWindowRect({ ...rect, x: rect.x + dx, y: rect.y + dy }, viewport)

  if (!snapping) {return next}

  const xs = [0, viewport.width, ...axisEdges(others, 'x')]
  const ys = [viewport.top, usableBottom(viewport), ...axisEdges(others, 'y')]
  const xOffsets = [nearest(next.x, xs, FLOATING_SNAP_THRESHOLD), nearest(next.x + next.width, xs, FLOATING_SNAP_THRESHOLD)]
    .flatMap((value, index) => value === null ? [] : [value - (index ? next.width : 0)])
  const yOffsets = [nearest(next.y, ys, FLOATING_SNAP_THRESHOLD), nearest(next.y + next.height, ys, FLOATING_SNAP_THRESHOLD)]
    .flatMap((value, index) => value === null ? [] : [value - (index ? next.height : 0)])

  next = {
    ...next,
    x: xOffsets.length ? nearest(next.x, xOffsets, Infinity)! : Math.round(next.x / FLOATING_GRID) * FLOATING_GRID,
    y: yOffsets.length ? nearest(next.y, yOffsets, Infinity)! : Math.round(next.y / FLOATING_GRID) * FLOATING_GRID
  }

  return clampWindowRect(next, viewport)
}

/** Resize from any edge/corner, applying snapping only to moving edges. */
export function resizeFloatingRect(
  rect: FloatingRect,
  edges: ReadonlySet<ResizeEdge>,
  dx: number,
  dy: number,
  minimum: { width: number; height: number },
  viewport: FloatingViewport,
  others: readonly FloatingRect[],
  snapping = true
): FloatingRect {
  let left = rect.x
  let right = rect.x + rect.width
  let top = rect.y
  let bottom = rect.y + rect.height

  if (edges.has('w')) {left = Math.min(left + dx, right - minimum.width)}
  if (edges.has('e')) {right = Math.max(right + dx, left + minimum.width)}
  if (edges.has('n')) {top = Math.min(top + dy, bottom - minimum.height)}
  if (edges.has('s')) {bottom = Math.max(bottom + dy, top + minimum.height)}

  if (edges.has('w')) {left = clamp(left, 0, right - minimum.width)}
  if (edges.has('e')) {right = clamp(right, left + minimum.width, viewport.width)}
  if (edges.has('n')) {top = clamp(top, viewport.top, bottom - minimum.height)}
  if (edges.has('s')) {bottom = clamp(bottom, top + minimum.height, usableBottom(viewport))}

  if (snapping) {
    const xs = [0, viewport.width, ...axisEdges(others, 'x')]
    const ys = [viewport.top, usableBottom(viewport), ...axisEdges(others, 'y')]
    if (edges.has('w')) {left = nearest(left, xs, FLOATING_SNAP_THRESHOLD) ?? Math.round(left / FLOATING_GRID) * FLOATING_GRID}
    if (edges.has('e')) {right = nearest(right, xs, FLOATING_SNAP_THRESHOLD) ?? Math.round(right / FLOATING_GRID) * FLOATING_GRID}
    if (edges.has('n')) {top = nearest(top, ys, FLOATING_SNAP_THRESHOLD) ?? Math.round(top / FLOATING_GRID) * FLOATING_GRID}
    if (edges.has('s')) {bottom = nearest(bottom, ys, FLOATING_SNAP_THRESHOLD) ?? Math.round(bottom / FLOATING_GRID) * FLOATING_GRID}
  }

  if (right - left < minimum.width) {
    if (edges.has('w')) {left = right - minimum.width} else {right = left + minimum.width}
  }
  if (bottom - top < minimum.height) {
    if (edges.has('n')) {top = bottom - minimum.height} else {bottom = top + minimum.height}
  }

  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** Narrowest default column in which project and chat names stay readable. */
const MIN_PROJECTS_WIDTH = 200

/** Deliberate first-run SPQR tiling. Unknown panes receive a grid cascade.
 *  Every column, and the splits inside the left and centre columns, keep a
 *  fixed share of the screen whether or not their neighbours are open, so a
 *  window never balloons to fill the space of windows that are hidden. */
export function defaultSpqrRects(ids: readonly string[], viewport: FloatingViewport): Record<string, FloatingRect> {
  const top = viewport.top
  const bottom = usableBottom(viewport)
  const width = viewport.width
  const height = bottom - top
  const columns = [
    { ids: ['sessions', 'spqr:rooms', 'spqr:command'], weight: .15 },
    { ids: ['workspace', 'spqr:everyone', 'hermes-bots:pane'], weight: .25 },
    { ids: ['spqr:forum'], weight: .45 },
    { ids: ['files', 'spqr:chats', 'spqr:feynman'], weight: .15 }
  ]
  const cuts = [0]

  columns.slice(0, -1).forEach(() => {
    const previousWeight = columns
      .slice(0, cuts.length)
      .reduce((sum, item) => sum + item.weight, 0)
    cuts.push(Math.round(width * previousWeight / FLOATING_GRID) * FLOATING_GRID)
  })
  cuts.push(width)

  // A narrow app window takes the missing width from the Colosseum, not the chat.
  const widen = Math.max(0, Math.min(MIN_PROJECTS_WIDTH, Math.round(width / 4)) - cuts[1]!)
  cuts[1]! += widen
  cuts[2]! += widen

  const bounds = new Map(columns.map((column, index) => [column.ids[0], [cuts[index]!, cuts[index + 1]!] as const]))
  const projectsBottom = top + Math.round(height * .5 / FLOATING_GRID) * FLOATING_GRID
  const roomsBottom = top + Math.round(height * .7 / FLOATING_GRID) * FLOATING_GRID
  const workspaceBottom = top + Math.round(height * .7 / FLOATING_GRID) * FLOATING_GRID
  const rects: Record<string, FloatingRect> = {}
  const put = (id: string, x1: number, y1: number, x2: number, y2: number) => {
    if (ids.includes(id)) {rects[id] = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }}
  }

  const left = bounds.get('sessions')!
  put('sessions', left[0], top, left[1], projectsBottom)
  put('spqr:rooms', left[0], projectsBottom, left[1], roomsBottom)
  put('spqr:command', left[0], roomsBottom, left[1], bottom)

  const center = bounds.get('workspace')!
  const centerMid = center[0] + Math.round((center[1] - center[0]) / 2 / FLOATING_GRID) * FLOATING_GRID
  put('workspace', center[0], top, center[1], workspaceBottom)
  put('spqr:everyone', center[0], workspaceBottom, centerMid, bottom)
  put('hermes-bots:pane', centerMid, workspaceBottom, center[1], bottom)

  const forum = bounds.get('spqr:forum')!
  put('spqr:forum', forum[0], top, forum[1], bottom)
  // A result is watched beside the chat that makes it, so it opens over the Colosseum.
  put('spqr:preview', forum[0], top, forum[1], bottom)

  // The far-right column: Files on top, then the Library and the Feynman
  // terminal sharing the space below it. Either half-edge window may be absent
  // (closed, or not registered), and the column must still tile exactly — so
  // the split is computed from whichever windows are actually present.
  const right = bounds.get('files')
  const hasLibrary = ids.includes('spqr:chats')
  const hasFeynman = ids.includes('spqr:feynman')
  const rightMid = top + Math.round(height * .48 / FLOATING_GRID) * FLOATING_GRID
  if (right) {
    const stackedTop = ids.includes('files') ? rightMid : top
    const stackedMid = stackedTop + Math.round((bottom - stackedTop) / 2 / FLOATING_GRID) * FLOATING_GRID
    const splitBottom = hasLibrary && hasFeynman
    put('files', right[0], top, right[1], hasLibrary || hasFeynman ? rightMid : bottom)
    put('spqr:chats', right[0], stackedTop, right[1], splitBottom ? stackedMid : bottom)
    put('spqr:feynman', right[0], splitBottom ? stackedMid : stackedTop, right[1], bottom)
  }

  // The Praetorium is a working surface opened OVER the tile, not a cell of
  // it: centred, wide enough for the chart beside the Orders column.
  if (ids.includes('spqr:bridge')) {
    const bridgeWidth = Math.min(1232, Math.round(width * 0.66 / FLOATING_GRID) * FLOATING_GRID)
    const bridgeHeight = Math.round(height * 0.86 / FLOATING_GRID) * FLOATING_GRID

    rects['spqr:bridge'] = clampWindowRect({
      x: Math.round((width - bridgeWidth) / 2 / FLOATING_GRID) * FLOATING_GRID,
      y: top + Math.round((height - bridgeHeight) / 2 / FLOATING_GRID) * FLOATING_GRID,
      width: bridgeWidth,
      height: bridgeHeight
    }, viewport)
  }

  // The Settings surface is an overlay window centered over the workspace.
  if (ids.includes('spqr:settings')) {
    const settingsWidth = Math.min(860, Math.round(width * 0.55 / FLOATING_GRID) * FLOATING_GRID)
    const settingsHeight = Math.round(height * 0.8 / FLOATING_GRID) * FLOATING_GRID

    rects['spqr:settings'] = clampWindowRect({
      x: Math.round((width - settingsWidth) / 2 / FLOATING_GRID) * FLOATING_GRID,
      y: top + Math.round((height - settingsHeight) / 2 / FLOATING_GRID) * FLOATING_GRID,
      width: settingsWidth,
      height: settingsHeight
    }, viewport)
  }

  // An extra chat covers the chat window, as a tab would, not the projects beside it.
  if (rects.workspace) {
    for (const id of ids.filter(id => id.startsWith('session-tile:'))) {
      rects[id] = rects.workspace
    }
  }

  ids.filter(id => !rects[id]).forEach((id, index) => {
    const size = Math.max(240, Math.floor(Math.min(width, height) * .35 / FLOATING_GRID) * FLOATING_GRID)
    rects[id] = clampWindowRect({ x: FLOATING_GRID * (index + 2), y: top + FLOATING_GRID * (index + 2), width: size, height: size }, viewport)
  })

  return rects
}
