import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { Bust } from './busts/Bust'
import { type Emperor, EMPERORS } from './emperors'
import { roman } from './roman'
import type { BridgeAgent } from './types'

interface Point {
  x: number
  y: number
}

/** A grape vine from the throne to a square: a drooping curve with leaves and a cluster. */
function Vine({ from, to, onCut, label }: { from: Point; to: Point; onCut?: () => void; label?: string }) {
  const midY = (from.y + to.y) / 2
  const d = `M${from.x},${from.y} C${from.x},${midY + 30} ${to.x},${midY - 30} ${to.x},${to.y}`

  const at = (t: number): Point => {
    // Point on the cubic, for placing leaves along the vine.
    const u = 1 - t
    const c1 = { x: from.x, y: midY + 30 }
    const c2 = { x: to.x, y: midY - 30 }

    return {
      x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x,
      y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y
    }
  }

  const leaves = [0.25, 0.5, 0.75].map(at)
  const grapes = at(0.62)

  return (
    <g className="throne-vine" data-draft={onCut ? undefined : ''}>
      {onCut && (
        <path
          aria-label={label}
          className="throne-vine-hit"
          d={d}
          onClick={onCut}
          role="button"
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
    </g>
  )
}

type Drag = { from: string | null; pointer: Point }

const rank = (body: string[], id: string) => {
  const i = body.indexOf(id)

  return i < 0 ? Number.MAX_SAFE_INTEGER : i
}

/**
 * Caesar's square: the emperor on his throne, and the squares beneath him.
 * Drag a grape vine from the throne's port to a square to have him delegate
 * to it (ComfyUI-style); drag a vine's end off its square, or click the vine,
 * to cut it. Vines decide who, and how many, he delegates to.
 */
export function Throne({
  agents,
  body,
  emperor,
  crowned,
  slots,
  brain,
  active,
  onBrain,
  onEmperor,
  onBody,
  onGiveTask,
  text
}: {
  agents: BridgeAgent[]
  body: string[]
  emperor: Emperor
  crowned: boolean
  slots: string[]
  brain: string
  active: null | number
  onBrain: (slot: string) => void
  onEmperor: (id: string) => void
  onBody: (body: string[]) => void
  onGiveTask: (index: number) => void
  text: { model: string; emperor: string; giveTask: string; ready: string; idle: string; dragHint: string }
}) {
  const stage = useRef<HTMLDivElement>(null)
  const port = useRef<HTMLSpanElement>(null)
  const squares = useRef(new Map<string, HTMLDivElement>())
  const [points, setPoints] = useState<{ from: Point; to: Record<string, Point> }>({ from: { x: 0, y: 0 }, to: {} })
  const [drag, setDrag] = useState<Drag | null>(null)

  const measure = useCallback(() => {
    const root = stage.current?.getBoundingClientRect()

    if (!root || !port.current) {return}

    const centre = (el: Element, edge: 'top' | 'bottom'): Point => {
      const r = el.getBoundingClientRect()

      return { x: r.left + r.width / 2 - root.left, y: (edge === 'top' ? r.top : r.bottom) - root.top }
    }

    const to: Record<string, Point> = {}
    squares.current.forEach((el, id) => {
      const socket = el.querySelector('.throne-socket')

      if (socket) {to[id] = centre(socket, 'top')}
    })
    setPoints({ from: centre(port.current, 'bottom'), to })
  }, [])

  useLayoutEffect(measure, [measure, agents, body])

  useEffect(() => {
    if (!stage.current) {return}
    const observer = new ResizeObserver(measure)
    observer.observe(stage.current)

    return () => observer.disconnect()
  }, [measure])

  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = stage.current!.getBoundingClientRect()

    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const startFromThrone = (e: React.PointerEvent) => {
    e.preventDefault()
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    setDrag({ from: null, pointer: local(e) })
  }

  // Grabbing a connected square's socket lifts that vine so it can be moved or cut.
  const startFromSquare = (id: string) => (e: React.PointerEvent) => {
    if (!body.includes(id)) {return startFromThrone(e)}
    e.preventDefault()
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    setDrag({ from: id, pointer: local(e) })
  }

  const move = (e: React.PointerEvent) => {
    if (drag) {setDrag({ ...drag, pointer: local(e) })}
  }

  const drop = (e: React.PointerEvent) => {
    if (!drag) {return}

    const target = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map(el => el.closest('[data-throne-square]'))
      .find(Boolean)
      ?.getAttribute('data-throne-square')

    let next = drag.from ? body.filter(id => id !== drag.from) : [...body]

    if (target && !next.includes(target)) {
      // Moving a vine keeps its place in the order; a new vine joins the end.
      const at = drag.from ? body.indexOf(drag.from) : next.length
      next = [...next.slice(0, at), target, ...next.slice(at)]
    }

    if (next.join('\n') !== body.join('\n')) {onBody(next)}
    setDrag(null)
  }

  const cut = (id: string) => onBody(body.filter(member => member !== id))

  return (
    <section className="throne" data-austere={emperor.austere || undefined} data-crowned={crowned || undefined}>
      <div className="throne-stage" onPointerCancel={() => setDrag(null)} onPointerMove={move} onPointerUp={drop} ref={stage}>
        <svg aria-hidden="false" className="throne-vines">
          {body.map(id =>
            points.to[id] && drag?.from !== id ? (
              <Vine from={points.from} key={id} label={`Cut the vine to ${id}`} onCut={() => cut(id)} to={points.to[id]} />
            ) : null
          )}
          {drag && <Vine from={points.from} to={drag.pointer} />}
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
            <label>
              {text.model}
              <select onChange={e => onBrain(e.target.value)} value={brain}>
                {slots.map(slot => (
                  <option key={slot} value={slot}>
                    {slot}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <span
            aria-label={text.dragHint}
            className="throne-port"
            onPointerDown={startFromThrone}
            ref={port}
            role="button"
            title={text.dragHint}
          />
        </div>

        <div className="throne-squares">
          {[...agents]
            // Joined squares first, in vine order (II, III, …); free squares after.
            .sort((a, b) => rank(body, a.id) - rank(body, b.id))
            .map(agent => {
            const index = body.indexOf(agent.id)
            const linked = index >= 0

            return (
              <div
                className="throne-plot"
                data-active={active === index || undefined}
                data-linked={linked || undefined}
                data-throne-square={agent.id}
                key={agent.id}
                ref={el => {
                  if (el) {squares.current.set(agent.id, el)}
                  else {squares.current.delete(agent.id)}
                }}
              >
                <span className="throne-socket" onPointerDown={startFromSquare(agent.id)} title={text.dragHint} />
                <span className="throne-plot-num">{linked ? roman(index + 2) : '·'}</span>
                <strong>{agent.id}</strong>
                <span className="throne-plot-state">
                  <span className={agent.enabled ? 'bridge-dot ok' : 'bridge-dot off'} />
                  {agent.enabled ? text.ready : text.idle}
                </span>
                {linked && (
                  <button
                    className="throne-give"
                    disabled={!agent.enabled}
                    onClick={() => onGiveTask(index)}
                    type="button"
                  >
                    {text.giveTask}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
