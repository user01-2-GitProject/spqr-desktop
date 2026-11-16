/** The throne's grape vines: their shape, and what dropping one does to the Body order. */

export interface Point {
  x: number
  y: number
}

/** A drooping cubic from the throne's port down to a square, with where its leaves and grapes sit. */
export function vineShape(from: Point, to: Point): { d: string; leaves: Point[]; grapes: Point } {
  const horizontal = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)
  const c1 = horizontal
    ? { x: from.x + (to.x - from.x) / 2, y: from.y }
    : { x: from.x, y: from.y + (to.y - from.y) / 2 + 30 }
  const c2 = horizontal
    ? { x: to.x - (to.x - from.x) / 2, y: to.y }
    : { x: to.x, y: to.y - (to.y - from.y) / 2 - 30 }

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

