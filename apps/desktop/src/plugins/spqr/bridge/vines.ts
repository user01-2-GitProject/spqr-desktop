/** The throne's grape vines: their shape, and what dropping one does to the Body order. */

export interface Point {
  x: number
  y: number
}

/** A drooping cubic from the throne's port down to a square, with where its leaves and grapes sit. */
export function vineShape(from: Point, to: Point): { d: string; leaves: Point[]; grapes: Point } {
  const midY = (from.y + to.y) / 2
  const c1 = { x: from.x, y: midY + 30 }
  const c2 = { x: to.x, y: midY - 30 }

  const at = (t: number): Point => {
    const u = 1 - t

    return {
      x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x,
      y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y
    }
  }

  return {
    d: `M${from.x},${from.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${to.x},${to.y}`,
    leaves: [0.25, 0.5, 0.75].map(at),
    grapes: at(0.62)
  }
}

/**
 * The Body after a vine is dropped. `from` is the square the vine was lifted
 * off (null for a new vine from the throne); `target` is the square it landed
 * on (null for empty ground, which cuts a lifted vine).
 *
 * A new vine joins the end of the line; a moved vine keeps its place. A
 * lifted vine dropped on a square that already has one takes that square
 * (the newest vine wins), and the square's old vine is cut.
 */
export function dropVine(body: string[], from: string | null, target: string | null | undefined): string[] {
  if (from && target && target !== from && body.includes(target)) {
    return body.filter(id => id !== target).map(id => (id === from ? target : id))
  }

  let next = from ? body.filter(id => id !== from) : [...body]

  if (target && !next.includes(target)) {
    const at = from ? body.indexOf(from) : next.length

    next = [...next.slice(0, at), target, ...next.slice(at)]
  }

  return next
}
