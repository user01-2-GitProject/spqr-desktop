import type { WorkflowLayout } from './layout'

export interface PositionDepth {
  depth: number
  id: string
}

/**
 * Positions read top-down like the vineyard: a delegator at the root rank, and
 * each vine pushing its target one rank lower. Positions without a vine stay
 * on the root rank, in their authored order.
 */
export function orderPositionsByDepth(layout: WorkflowLayout): PositionDepth[] {
  const sourceOf = new Map<string, string>()

  Object.values(layout.vines).forEach(vine => sourceOf.set(vine.toPositionId, vine.fromPositionId))

  const resolved = new Map<string, number>()

  const depthOf = (id: string, path: Set<string>): number => {
    const known = resolved.get(id)

    if (known !== undefined) {return known}
    const source = sourceOf.get(id)

    if (!source || path.has(id)) {
      resolved.set(id, 0)

      return 0
    }

    path.add(id)
    const depth = depthOf(source, path) + 1

    resolved.set(id, depth)

    return depth
  }

  return layout.positionOrder
    .map((id, index) => ({ depth: depthOf(id, new Set<string>()), id, index }))
    .sort((a, b) => a.depth - b.depth || a.index - b.index)
    .map(({ depth, id }) => ({ depth, id }))
}
