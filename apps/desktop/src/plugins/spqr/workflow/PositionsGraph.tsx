import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { roman } from '../bridge/roman'

import type { DiscoveredOccupant } from './discovery'
import { orderPositionsByDepth } from './graph'
import type { WorkflowLayout } from './layout'

const keyOf = (occupant: { agentId: string; slot: string }) => `${occupant.slot}\0${occupant.agentId}`

interface Point {
  x: number
  y: number
}

/**
 * The workflow's fixed squares with their grapevines. The companion column is
 * narrow, so squares stack in rows by vine depth and each vine curves down the
 * gutter into its target. Assigning an occupant or replanting a vine happens on
 * the square itself, independently of the others.
 */
export function PositionsGraph({
  available,
  layout,
  onAssign,
  onConnect
}: {
  available: DiscoveredOccupant[]
  layout: WorkflowLayout
  onAssign: (positionId: string, value: string) => void
  onConnect: (positionId: string, source: string) => void
}) {
  const frame = useRef<HTMLDivElement>(null)
  const boxes = useRef(new Map<string, HTMLElement>())
  const [edges, setEdges] = useState<{ d: string; id: string }[]>([])

  const ordered = useMemo(() => orderPositionsByDepth(layout), [layout])

  const rows = useMemo(() => {
    const byDepth = new Map<number, string[]>()

    ordered.forEach(({ depth, id }) => byDepth.set(depth, [...(byDepth.get(depth) ?? []), id]))

    return [...byDepth.entries()].sort(([a], [b]) => a - b).map(([depth, ids]) => ({ depth, ids }))
  }, [ordered])

  const sourceOf = useMemo(() => {
    const byTarget = new Map<string, string>()

    Object.values(layout.vines).forEach(vine => byTarget.set(vine.toPositionId, vine.fromPositionId))

    return byTarget
  }, [layout.vines])

  const measure = useCallback(() => {
    const root = frame.current?.getBoundingClientRect()

    if (!root) {return}

    const centre = (el: HTMLElement, edge: 'bottom' | 'top'): Point => {
      const rect = el.getBoundingClientRect()

      return { x: rect.left + rect.width / 2 - root.left, y: (edge === 'top' ? rect.top : rect.bottom) - root.top }
    }

    const next: { d: string; id: string }[] = []

    Object.values(layout.vines).forEach(vine => {
      const from = boxes.current.get(vine.fromPositionId)
      const to = boxes.current.get(vine.toPositionId)

      if (!from || !to) {return}

      const start = centre(from, 'bottom')
      const end = centre(to, 'top')

      // Unmeasured (none laid out yet): there is no curve to draw.
      if (!start.y || !end.y) {return}

      const reach = Math.max(18, Math.abs(end.y - start.y) / 2)

      next.push({ id: vine.id, d: `M${start.x},${start.y} C${start.x},${start.y + reach} ${end.x},${end.y - reach} ${end.x},${end.y}` })
    })

    setEdges(next)
  }, [layout.vines])

  useLayoutEffect(measure, [measure, layout])

  useEffect(() => {
    const root = frame.current

    if (!root) {return}

    const observer = new ResizeObserver(measure)

    observer.observe(root)

    return () => observer.disconnect()
  }, [measure])

  return (
    <div className="spqr-vine-graph" ref={frame}>
      <svg aria-hidden="true" className="spqr-vine-lines">
        <defs>
          <marker id="spqr-vine-arrow" markerHeight="6" markerWidth="6" orient="auto" refX="5" refY="3" viewBox="0 0 6 6">
            <path className="spqr-vine-tip" d="M0,0 L6,3 L0,6 Z" />
          </marker>
        </defs>
        {edges.map(edge => (
          <path className="spqr-vine-line" d={edge.d} key={edge.id} markerEnd="url(#spqr-vine-arrow)" />
        ))}
      </svg>

      {rows.map(row => (
        <div className="spqr-vine-row" data-depth={row.depth} key={row.depth}>
          {row.ids.map(id => {
            const position = layout.positions[id]
            const occupant = position?.occupant ?? null

            if (!position) {return null}

            const index = layout.positionOrder.indexOf(id)

            const enabled = occupant
              ? available.some(item => keyOf(item) === keyOf(occupant) && item.enabled)
              : false

            const known = Boolean(occupant) && !available.some(item => keyOf(item) === keyOf(occupant!))

            return (
              <article
                aria-label={occupant ? `${position.label}: ${occupant.slot} · ${occupant.agentId}` : `${position.label}: unassigned`}
                className="spqr-vine-node"
                data-linked={occupant ? '' : undefined}
                data-position-id={id}
                key={id}
                ref={el => {
                  if (el) {boxes.current.set(id, el)}
                  else {boxes.current.delete(id)}
                }}
              >
                <div className="spqr-vine-node-head">
                  <b className="spqr-vine-num">{roman(index + 1)}</b>
                  <strong>{position.label}</strong>
                  {occupant && (
                    <span className="spqr-vine-state" data-enabled={enabled || undefined}>
                      <i aria-hidden="true" />
                      {enabled ? 'ready' : 'unavailable'}
                    </span>
                  )}
                </div>
                <p className="spqr-vine-occupant">{occupant ? `${occupant.slot} · ${occupant.agentId}` : 'Unassigned'}</p>
                <label>
                  Occupant
                  <select aria-label={`${position.label} occupant`} onChange={event => onAssign(id, event.target.value)} value={occupant ? keyOf(occupant) : ''}>
                    <option value="">Unassigned</option>
                    {known && <option value={keyOf(occupant!)}>{occupant!.slot} · {occupant!.agentId} · offline</option>}
                    {available.map(item => (
                      <option key={keyOf(item)} value={keyOf(item)}>
                        {item.slot} · {item.agentId}{item.enabled ? '' : ' · unavailable'}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Grapevine from
                  <select aria-label={`${position.label} grapevine source`} onChange={event => onConnect(id, event.target.value)} value={sourceOf.get(id) ?? ''}>
                    <option value="">No vine</option>
                    {layout.positionOrder.filter(other => other !== id).map(other => (
                      <option key={other} value={other}>{layout.positions[other]!.label}</option>
                    ))}
                  </select>
                </label>
              </article>
            )
          })}
        </div>
      ))}
    </div>
  )
}
