import { useCallback, useRef, useState } from 'react'

import { FIT_MIN_SCALE, useZoomPan } from '@/components/ui/use-zoom-pan'

import { Bust } from './busts/Bust'
import { type Emperor, EMPERORS } from './emperors'
import { roman } from './roman'
import type { BridgeAgent } from './types'
import { type WorkflowLayout } from '../workflow/layout'
import { type Point, vineShape } from './vines'

/** A grape vine from the throne to a square: a drooping curve with leaves and a cluster. */
function Vine({ from, to, onCut, onSelect, selected, label }: { from: Point; to: Point; onCut?: () => void; onSelect?: () => void; selected?: boolean; label?: string }) {
  const { d, leaves, grapes } = vineShape(from, to)
  const midpoint = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }

  return (
    <g className="throne-vine" data-draft={onSelect ? undefined : ''} data-selected={selected || undefined}>
      {onSelect && (
        <path
          aria-label={label}
          className="throne-vine-hit"
          d={d}
          onClick={onSelect}
          onKeyDown={e => {if (e.key === 'Enter' || e.key === ' ') {e.preventDefault(); onSelect()}}}
          role="button"
          tabIndex={0}
        >
          <title>{label}</title>
        </path>
      )}
      <path className="throne-vine-stem" d={d} />
      {leaves.map((p, i) => (
        <path
          className="throne-vine-leaf"
          d={`M${p.x},${p.y} q${i % 2 ? 9 : -9},-6 ${i % 2 ? 14 : -14},2 q${i % 2 ? -6 : 6},6 ${i % 2 ? -14 : 14},-2z`}
          key={i}
        />
      ))}
      {[
        [0, 0],
        [5, 0],
        [-5, 0],
        [2.5, 4.5],
        [-2.5, 4.5],
        [0, 9]
      ].map(([dx, dy], i) => (
        <circle className="throne-vine-grape" cx={grapes.x + dx} cy={grapes.y + 6 + dy} key={i} r={2.8} />
      ))}
      {selected && onCut && <g aria-label={label} className="throne-vine-cut" onClick={onCut} onKeyDown={e => {if (e.key === 'Enter' || e.key === ' ') {e.preventDefault(); onCut()}}} role="button" tabIndex={0} transform={`translate(${midpoint.x} ${midpoint.y})`}>
        <circle r="9" />
        <text aria-hidden="true" textAnchor="middle" y="4">×</text>
      </g>}
    </g>
  )
}

type Drag = { from: string; vineId?: string; pointer: Point }
type TileDrag = { id: string; offset: Point; pointerId: number; start: Point }
/** One choice in a tile's agent picker. */
export type OccupantChoice = { value: string; label: string }
const KEYBOARD_STEP = 20
const TILE = { width: 160, height: 96 }
// The emperor's card (.throne-square) sits at left 270px, top 8px, 22rem wide
// and ~330px tall, centred on x≈446. Default tiles go BELOW it: the Delegator
// centred under the card, then rows of four positions centred under that.
const autoAt = (id: string, order: string[]): Point => {
  if (id === 'delegator') {return { x: 360, y: 360 }}
  const index = order.filter(item => item !== 'delegator').indexOf(id)
  return { x: 100 + (index % 4) * 180, y: 540 + Math.floor(index / 4) * 140 }
}
const edgePoints = (from: Point, to: Point): { from: Point; to: Point } => ({
  from: { x: from.x + TILE.width / 2, y: from.y + TILE.height },
  to: { x: to.x + TILE.width / 2, y: to.y }
})
const roleOf = (id: string) => id === 'delegator' ? 'Legatus' : 'Adiutor'
/** "Legatus", or "Adiutor II" by the position's place in the order. */
export const positionTitle = (layout: Pick<WorkflowLayout, 'positionOrder'>, id: string) =>
  id === 'delegator' ? roleOf(id) : `${roleOf(id)} ${roman(layout.positionOrder.indexOf(id) + 1)}`

/**
 * Caesar's square: the emperor on his throne, and the squares beneath him.
 * Each position has an independent port; vines are the shared workflow graph.
 */
export function Throne({
  agents,
  layout,
  emperor,
  crowned,
  active,
  onEmperor,
  onAddVine,
  onMoveVine,
  onCutVine,
  onMovePosition,
  onTidy,
  toolbar,
  occupantChoices,
  occupantValue,
  onAssign,
  onRemove,
  onSelect,
  text
}: {
  agents: Array<BridgeAgent & { slot: string }>
  layout: WorkflowLayout
  emperor: Emperor
  crowned: boolean
  active: string | null
  onEmperor: (id: string) => void
  onAddVine: (from: string, to: string) => void
  onMoveVine: (vineId: string, from: string, to: string) => void
  onCutVine: (vineId: string) => void
  onMovePosition: (positionId: string, at: Point) => void
  onTidy: () => void
  /** Extra toolbar buttons beside Tidy. */
  toolbar?: React.ReactNode
  /** Agents and bots a tile can hold, for the picker on each tile. */
  occupantChoices: (positionId: string) => OccupantChoice[]
  occupantValue: (positionId: string) => string
  onAssign: (positionId: string, value: string) => void
  onRemove: (positionId: string) => void
  /** A tile was clicked (not dragged): it becomes the target of the next order. */
  onSelect: (positionId: string) => void
  text: { emperor: string; ready: string; idle: string; dragHint: string }
}) {
  const stage = useRef<HTMLDivElement>(null)
  const fit = useZoomPan<HTMLDivElement>({ enabled: false, minScale: FIT_MIN_SCALE })
  const [drag, setDrag] = useState<Drag | null>(null)
  const [tileDrag, setTileDrag] = useState<TileDrag | null>(null)
  const [draftAt, setDraftAt] = useState<Record<string, Point>>({})
  const [selectedVine, setSelectedVine] = useState<string | null>(null)
  const setStage = useCallback((node: HTMLDivElement | null) => {
    stage.current = node
    fit.setContentEl(node)
  }, [fit.setContentEl])
  const at = (id: string) => draftAt[id] ?? layout.positions[id]?.at ?? autoAt(id, layout.positionOrder)
  const reachable = reachableFromDelegator(layout)
  const roleLabel = (id: string) => positionTitle(layout, id)
  const stageSize = layout.positionOrder.reduce((size, id) => {
    const point = at(id)
    return { width: Math.max(size.width, point.x + TILE.width + 40), height: Math.max(size.height, point.y + TILE.height + 40) }
  }, { width: 760, height: 540 })

  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = stage.current!.getBoundingClientRect()

    return { x: (e.clientX - r.left) / fit.scale, y: (e.clientY - r.top) / fit.scale }
  }
  const tileAtPointer = (pointer: Point, offset: Point): Point => ({
    x: Math.max(0, pointer.x - offset.x),
    y: Math.max(0, pointer.y - offset.y)
  })

  const startPort = (id: string, e: React.PointerEvent, moveIncoming = false) => {
    e.preventDefault()
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    const vine = moveIncoming ? Object.values(layout.vines).find(item => item.toPositionId === id) : undefined
    if (moveIncoming && !vine) {return}
    setDrag({ from: vine?.fromPositionId ?? id, vineId: vine?.id, pointer: local(e) })
  }

  const move = (e: React.PointerEvent) => {
    if (drag) {setDrag({ ...drag, pointer: local(e) })}
    if (tileDrag && e.pointerId === tileDrag.pointerId) {
      const pointer = local(e)
      setDraftAt(current => ({ ...current, [tileDrag.id]: tileAtPointer(pointer, tileDrag.offset) }))
    }
  }

  const drop = (e: React.PointerEvent) => {
    if (tileDrag && e.pointerId === tileDrag.pointerId) {
      const end = tileAtPointer(local(e), tileDrag.offset)
      // A press that barely moved is a click: choose the tile instead of moving it.
      if (Math.hypot(end.x - tileDrag.start.x, end.y - tileDrag.start.y) < 4) {onSelect(tileDrag.id)}
      else {onMovePosition(tileDrag.id, end)}
      setTileDrag(null)
      setDraftAt(current => {
        const next = { ...current }
        delete next[tileDrag.id]
        return next
      })
      return
    }
    if (!drag) {return}

    const target = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map(el => el.closest('[data-throne-input]'))
      .find(Boolean)
      ?.getAttribute('data-throne-input')

    if (target && drag.from !== target) {
      if (drag.vineId) {onMoveVine(drag.vineId, drag.from, target)}
      else {onAddVine(drag.from, target)}
    } else if (!target && drag.vineId) {onCutVine(drag.vineId)}
    setDrag(null)
  }
  const startTile = (id: string, e: React.PointerEvent) => {
    if ((e.target as Element).closest('button, select, label, .throne-socket, .throne-output-port')) {return}
    const point = at(id)
    const pointer = local(e)
    ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
    setTileDrag({ id, pointerId: e.pointerId, start: point, offset: { x: pointer.x - point.x, y: pointer.y - point.y } })
  }
  const nudge = (id: string, e: React.KeyboardEvent) => {
    if ((e.target as Element) !== e.currentTarget) {return}
    if (e.key === 'Enter' || e.key === ' ') {e.preventDefault(); onSelect(id); return}
    const delta = { ArrowLeft: [-KEYBOARD_STEP, 0], ArrowRight: [KEYBOARD_STEP, 0], ArrowUp: [0, -KEYBOARD_STEP], ArrowDown: [0, KEYBOARD_STEP] }[e.key]
    if (!delta) {return}
    e.preventDefault()
    const point = at(id)
    onMovePosition(id, { x: Math.max(0, point.x + delta[0]), y: Math.max(0, point.y + delta[1]) })
  }
  const positionAgent = (id: string) => {
    const occupant = layout.positions[id]?.occupant
    return agents.find(agent => agent.id === occupant?.agentId && agent.slot === occupant?.slot)
  }

  return (
    <section className="throne" data-austere={emperor.austere || undefined} data-crowned={crowned || undefined}>
      <div className="throne-toolbar"><button onClick={onTidy} type="button">Tidy</button>{toolbar}</div>
      <div className="throne-viewport" ref={fit.ref}>
      <div className="throne-stage" onKeyDown={e => {
        if (selectedVine && (e.key === 'Delete' || e.key === 'Backspace')) {onCutVine(selectedVine); setSelectedVine(null)}
      }} onPointerCancel={() => {setDrag(null); setTileDrag(null); setDraftAt({})}} onPointerMove={move} onPointerUp={drop} ref={setStage} style={{ ...fit.style, width: stageSize.width, height: stageSize.height }}>
        <svg aria-hidden="false" className="throne-vines">
          {Object.values(layout.vines).map(vine => {
            if (drag?.vineId === vine.id) {return null}
            const points = edgePoints(at(vine.fromPositionId), at(vine.toPositionId))
            return <Vine from={points.from} key={vine.id} label={`Cut the vine to ${roleLabel(vine.toPositionId)}`} onCut={() => {onCutVine(vine.id); setSelectedVine(null)}} onSelect={() => setSelectedVine(vine.id)} selected={selectedVine === vine.id} to={points.to} />
          })}
          {drag && <Vine from={edgePoints(at(drag.from), { x: drag.pointer.x - TILE.width / 2, y: drag.pointer.y - TILE.height / 2 }).from} to={drag.pointer} />}
        </svg>

        <div className="throne-square">
          <div aria-hidden="true" className="throne-columns" />
          <span className="throne-inscription">{emperor.inscription ?? 'Imperator'}</span>
          <Bust
            className="throne-bust"
            id={emperor.id}
            label={crowned ? emperor.name : `${emperor.name}, awaiting a model`}
            tone={crowned ? 'marble' : 'silhouette'}
          />
          <strong className="throne-name">{emperor.name}</strong>
          <span className="throne-title">{emperor.title}</span>
          <div className="throne-controls">
            <label>
              {text.emperor}
              <select onChange={e => onEmperor(e.target.value)} value={emperor.id}>
                {EMPERORS.map(e => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="throne-squares">
          {layout.positionOrder.map(id => {
            const position = layout.positions[id]!
            const agent = positionAgent(id)
            const linked = Object.values(layout.vines).some(vine => vine.toPositionId === id)
            return (
              <div
                className={id === 'delegator' ? 'throne-delegator' : 'throne-plot'}
                aria-label={`${roleLabel(id)}: ${position.occupant ? position.occupant.agentId : 'empty'}`}
                data-active={active === id || undefined}
                data-linked={linked || undefined}
                data-dragging={tileDrag?.id === id || undefined}
                data-throne-square={id}
                key={id}
                onKeyDown={e => nudge(id, e)}
                onPointerDown={e => startTile(id, e)}
                style={{ left: at(id).x, top: at(id).y }}
                tabIndex={0}
              >
                <button className="throne-socket" data-throne-input={id} onPointerDown={e => startPort(id, e, true)} type="button" aria-label={`${roleLabel(id)} incoming vine port`} />
                <span className="throne-plot-role">{roleLabel(id)}</span>
                {id !== 'delegator' && (
                  <button aria-label={`Remove ${roleLabel(id)}`} className="throne-remove" onClick={() => onRemove(id)} type="button">×</button>
                )}
                <select
                  aria-label={`${roleLabel(id)} agent`}
                  className="throne-occupant"
                  onChange={e => onAssign(id, e.target.value)}
                  value={occupantValue(id)}
                >
                  <option value="">Empty</option>
                  {occupantChoices(id).map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
                </select>
                <span className="throne-plot-state">
                  <span className={agent?.enabled ? 'bridge-dot ok' : 'bridge-dot off'} />
                  {!position.occupant ? 'no agent' : agent?.enabled ? (reachable.has(id) ? text.ready : 'not connected') : text.idle}
                </span>
                <button className="throne-output-port" onPointerDown={e => startPort(id, e)} type="button" aria-label={`${roleLabel(id)} outgoing vine port`} />
              </div>
            )
          })}
        </div>
      </div>
      </div>
    </section>
  )
}

/** Positions the Imperator reaches through grapevines, the Imperator included. */
export function reachableFromDelegator(layout: { vines: Record<string, { fromPositionId: string; toPositionId: string }> }): Set<string> {
  const reached = new Set(['delegator'])
  const queue = ['delegator']

  while (queue.length) {
    const from = queue.shift() as string

    for (const vine of Object.values(layout.vines)) {
      if (vine.fromPositionId === from && !reached.has(vine.toPositionId)) {
        reached.add(vine.toPositionId)
        queue.push(vine.toPositionId)
      }
    }
  }

  return reached
}
