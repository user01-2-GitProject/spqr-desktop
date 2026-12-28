import { Button } from '@hermes/plugin-sdk'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'

import { resolveLinks } from './links'
import type { MemoryGraphModel } from './links'
import type { MemoryNote } from './types'

interface Point {
  x: number
  y: number
}
interface View {
  x: number
  y: number
  scale: number
}
export interface MemoryGraphCopy {
  graphLabel: string
  zoomIn: string
  zoomOut: string
  reset: string
  neighbors: string
  empty: string
  help: string
  canvasLabel: string
  details: string
  missingSuffix: string
  count: (nodes: number, links: number) => string
  missingLabel: (title: string) => string
  openLabel: (title: string) => string
}
export const DEFAULT_MEMORY_GRAPH_COPY: MemoryGraphCopy = {
  graphLabel: 'Memory link graph',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  reset: 'Reset map',
  neighbors: 'Selected note and neighbors',
  empty: 'Create a note to begin your memory map. Link notes with [[Note title]].',
  help: 'Drag the background to pan, drag nodes to arrange, and scroll to zoom. Select a note with Enter or the list below. Dashed nodes are missing or ambiguous links.',
  canvasLabel: 'Interactive note connections',
  details: 'Notes and unresolved links',
  missingSuffix: 'missing or ambiguous target',
  count: (nodes, links) => `${nodes} nodes · ${links} links`,
  missingLabel: title => `${title}: missing or ambiguous target`,
  openLabel: title => `Open ${title}`
}
interface Props {
  notes: MemoryNote[]
  selectedId: string | null
  onSelect: (id: string) => void
  copy?: MemoryGraphCopy
}
const WIDTH = 1000
const HEIGHT = 600
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const LARGE_GRAPH = 200
/** In graphs bigger than this, only the selection, its neighbors and the hubs carry labels. */
const LABEL_LIMIT = 80
const HUB_LABELS = 24
/** At most this many of the selection's neighbours are labelled, best linked first. */
const NEIGHBOR_LABELS = 12
/** Big libraries need far smaller fits than a handful of notes (5,000 notes ≈ 0.08). */
const MIN_SCALE = 0.04
/** In a big library, notes 22px apart on screen can carry the hubs' labels; 60px, every label. */
const HUB_LABEL_GAP = 22
const ALL_LABEL_GAP = 60
const SPIRAL_SPACING = 46
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

function degrees(graph: MemoryGraphModel): Map<string, number> {
  const degree = new Map(graph.nodes.map(node => [node.id, 0]))

  for (const edge of graph.edges) {
    if (edge.source === edge.target) {continue}
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1)
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1)
  }

  return degree
}

/** Notes ordered by link count, most linked first; ties keep their list order. */
function byDegree(graph: MemoryGraphModel): string[] {
  const degree = degrees(graph)

  return graph.nodes
    .map((node, index) => ({ id: node.id, index, degree: degree.get(node.id) ?? 0 }))
    .sort((a, b) => b.degree - a.degree || a.index - b.index)
    .map(item => item.id)
}

function spiral(graph: MemoryGraphModel): Record<string, Point> {
  const points: Record<string, Point> = Object.create(null)

  byDegree(graph).forEach((id, index) => {
    const radius = SPIRAL_SPACING * Math.sqrt(index + 0.5)
    const angle = index * GOLDEN_ANGLE
    points[id] = { x: WIDTH / 2 + Math.cos(angle) * radius, y: HEIGHT / 2 + Math.sin(angle) * radius }
  })

  return points
}

/** Deterministic force relaxation, with no perpetual motion or animation dependency. */
function layout(graph: MemoryGraphModel): Record<string, Point> {
  const points: Record<string, Point> = Object.create(null)
  const count = graph.nodes.length
  const radius = Math.min(220, 60 + count * 5)
  graph.nodes.forEach((node, index) => {
    const angle = (index * Math.PI * 2) / Math.max(1, count)
    points[node.id] =
      count === 1 ? { x: 500, y: 300 } : { x: 500 + Math.cos(angle) * radius, y: 300 + Math.sin(angle) * radius }
  })

  // Large libraries skip the pairwise relaxation (it is O(n²)) and use a
  // sunflower spiral instead: evenly spaced, no overlap, best-linked notes in
  // the middle. fitView scales the whole spread into the window.
  if (count > LARGE_GRAPH) {return spiral(graph)}

  for (let step = 0; step < 65; step++) {
    const forces: Record<string, Point> = Object.create(null)

    for (const node of graph.nodes)
      {forces[node.id] = { x: (500 - points[node.id].x) * 0.008, y: (300 - points[node.id].y) * 0.008 }}

    for (let i = 0; i < count; i++)
      {for (let j = i + 1; j < count; j++) {
        const a = graph.nodes[i].id,
          b = graph.nodes[j].id

        const dx = points[a].x - points[b].x,
          dy = points[a].y - points[b].y

        const d2 = Math.max(80, dx * dx + dy * dy),
          strength = 850 / d2

        forces[a].x += dx * strength
        forces[a].y += dy * strength
        forces[b].x -= dx * strength
        forces[b].y -= dy * strength
      }}

    for (const edge of graph.edges) {
      if (edge.source === edge.target) {continue}

      const a = points[edge.source],
        b = points[edge.target]

      const dx = b.x - a.x,
        dy = b.y - a.y,
        distance = Math.max(1, Math.hypot(dx, dy))

      const pull = ((distance - 105) * 0.025) / distance
      forces[edge.source].x += dx * pull
      forces[edge.source].y += dy * pull
      forces[edge.target].x -= dx * pull
      forces[edge.target].y -= dy * pull
    }

    for (const node of graph.nodes) {
      const p = points[node.id],
        f = forces[node.id]

      p.x = clamp(p.x + clamp(f.x, -10, 10), 55, WIDTH - 55)
      p.y = clamp(p.y + clamp(f.y, -10, 10), 45, HEIGHT - 45)
    }
  }

  return points
}

/** Fit node centers plus their labels into the viewport, including single-note libraries. */
function fitView(positions: Record<string, Point>): View {
  const points = Object.values(positions)

  if (!points.length) {return { x: 0, y: 0, scale: 1 }}

  const xs = points.map(point => point.x),
    ys = points.map(point => point.y)

  const left = Math.min(...xs),
    right = Math.max(...xs)

  const top = Math.min(...ys),
    bottom = Math.max(...ys)

  const scale = clamp(Math.min((WIDTH - 80) / (right - left + 220), (HEIGHT - 80) / (bottom - top + 120)), MIN_SCALE, 2.5)

  return { x: WIDTH / 2 - ((left + right) / 2) * scale, y: HEIGHT / 2 - ((top + bottom) / 2) * scale, scale }
}

export function MemoryGraph({ notes, selectedId, onSelect, copy = DEFAULT_MEMORY_GRAPH_COPY }: Props) {
  const graph = useMemo(() => resolveLinks(notes), [notes])
  const initialPositions = useMemo(() => layout(graph), [graph])
  const fittedView = useMemo(() => fitView(initialPositions), [initialPositions])
  const [positions, setPositions] = useState(initialPositions)
  const [view, setView] = useState<View>(fittedView)
  const [localOnly, setLocalOnly] = useState(false)
  const svg = useRef<SVGSVGElement>(null)
  const viewRef = useRef(view)
  viewRef.current = view

  const gesture = useRef<{ pointer: number; start: Point; original: Point; nodeId?: string; scale: number } | null>(
    null
  )

  // Refreshes replace note objects and can reorder them by modification time.
  // Only a changed set of nodes/connections should discard a user's arrangement.
  const topology = JSON.stringify({
    nodes: graph.nodes.map(node => node.id).sort(),
    edges: graph.edges
      .map(edge => [edge.source, edge.target])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  })

  const [arrangedTopology, setArrangedTopology] = useState(topology)
  const moved = useRef(false)
  useEffect(() => {
    if (arrangedTopology === topology) {
      return
    }

    setArrangedTopology(topology)
    setPositions(initialPositions)
    setView(fittedView)
  }, [topology, arrangedTopology, initialPositions, fittedView])

  const neighbors = useMemo(() => {
    const ids = new Set<string>(selectedId ? [selectedId] : [])

    for (const edge of graph.edges) {
      if (edge.source === selectedId) {ids.add(edge.target)}

      if (edge.target === selectedId) {ids.add(edge.source)}
    }

    return ids
  }, [graph, selectedId])

  const visibleNodes = localOnly && selectedId ? graph.nodes.filter(node => neighbors.has(node.id)) : graph.nodes
  // Hundreds of labels in one view are unreadable. Past LABEL_LIMIT the
  // selection and its best-linked neighbours are labelled; a big library (drawn
  // as a spiral) adds the hubs, then every label, as zooming spreads the notes
  // apart on screen. Every note keeps its title on hover and in the list.
  const large = graph.nodes.length > LARGE_GRAPH
  const ranked = useMemo(() => byDegree(graph), [graph])
  const screenGap = SPIRAL_SPACING * view.scale

  const labelled = useMemo(() => {
    if (visibleNodes.length <= LABEL_LIMIT) {return null}

    if (large && screenGap >= ALL_LABEL_GAP) {return null}
    const ids = new Set<string>(selectedId ? [selectedId] : [])
    ranked.filter(id => id !== selectedId && neighbors.has(id)).slice(0, NEIGHBOR_LABELS).forEach(id => ids.add(id))

    if (!large || screenGap >= HUB_LABEL_GAP) {ranked.slice(0, HUB_LABELS).forEach(id => ids.add(id))}

    return ids
  }, [large, neighbors, ranked, screenGap, selectedId, visibleNodes.length])

  // A big library keeps notes and labels a constant size on screen at any zoom.
  const ink = large ? 1 / view.scale : 1
  const visibleIds = new Set(visibleNodes.map(node => node.id))
  const visibleEdges = graph.edges.filter(edge => visibleIds.has(edge.source) && visibleIds.has(edge.target))

  function canvasPoint(clientX: number, clientY: number): Point {
    const matrix = svg.current?.getScreenCTM()

    if (!matrix) {return { x: 0, y: 0 }}
    const p = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse())

    return { x: p.x, y: p.y }
  }

  function zoom(factor: number, anchor: Point = { x: 500, y: 300 }) {
    setView(current => {
      const scale = clamp(current.scale * factor, MIN_SCALE, 5)
      const ratio = scale / current.scale

      return { scale, x: anchor.x - (anchor.x - current.x) * ratio, y: anchor.y - (anchor.y - current.y) * ratio }
    })
  }

  useEffect(() => {
    const element = svg.current

    if (!element) {return}

    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      zoom(Math.exp(-clamp(event.deltaY, -150, 150) * 0.003), canvasPoint(event.clientX, event.clientY))
    }

    element.addEventListener('wheel', wheel, { passive: false })

    return () => element.removeEventListener('wheel', wheel)
  }, [notes.length])

  function begin(event: PointerEvent<SVGElement>, nodeId?: string) {
    if (event.button !== 0 || gesture.current) {return}
    event.stopPropagation()
    const point = canvasPoint(event.clientX, event.clientY)
    const current = viewRef.current
    gesture.current = {
      pointer: event.pointerId,
      start: point,
      original: nodeId ? (positions[nodeId] ?? initialPositions[nodeId]) : { x: current.x, y: current.y },
      nodeId,
      scale: current.scale
    }
    moved.current = false
    svg.current?.setPointerCapture(event.pointerId)
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const active = gesture.current

    if (!active || active.pointer !== event.pointerId) {return}
    const point = canvasPoint(event.clientX, event.clientY)

    const dx = point.x - active.start.x,
      dy = point.y - active.start.y

    if (Math.hypot(dx, dy) > 3) {moved.current = true}

    if (active.nodeId) {
      const id = active.nodeId
      setPositions(current => ({
        ...current,
        [id]: { x: active.original.x + dx / active.scale, y: active.original.y + dy / active.scale }
      }))
    } else {setView(current => ({ ...current, x: active.original.x + dx, y: active.original.y + dy }))}
  }

  function end(event: PointerEvent<SVGSVGElement>) {
    if (gesture.current?.pointer !== event.pointerId) {return}
    const selectedNode = gesture.current.nodeId
    gesture.current = null

    if (event.type === 'pointerup' && selectedNode && !moved.current) {onSelect(selectedNode)}

    if (svg.current?.hasPointerCapture(event.pointerId)) {svg.current.releasePointerCapture(event.pointerId)}
  }

  function keyboard(event: KeyboardEvent<SVGGElement>, id: string) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelect(id)
    }
  }

  return (
    <section aria-label={copy.graphLabel} data-part="memory-graph" style={{ color: 'var(--ui-text-primary)' }}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-part="memory-graph-toolbar">
        <Button aria-label={copy.zoomIn} onClick={() => zoom(1.25)} size="sm" type="button" variant="ghost">
          +
        </Button>
        <Button aria-label={copy.zoomOut} onClick={() => zoom(0.8)} size="sm" type="button" variant="ghost">
          −
        </Button>
        <Button
          onClick={() => {
            const next = layout(graph)
            setView(fitView(next))
            setPositions(next)
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          {copy.reset}
        </Button>
        <label className="inline-flex items-center gap-2">
          <input
            checked={localOnly}
            disabled={!selectedId}
            onChange={event => setLocalOnly(event.target.checked)}
            type="checkbox"
          />
          {copy.neighbors}
        </label>
        {notes.length > 0 && <span>{copy.count(visibleNodes.length, visibleEdges.length)}</span>}
      </div>
      {notes.length === 0 ? (
        <p data-part="memory-graph-empty">{copy.empty}</p>
      ) : (
        <>
          <p data-part="memory-graph-help">{copy.help}</p>
          <svg
            aria-label={copy.canvasLabel}
            data-part="memory-graph-canvas"
            onLostPointerCapture={() => {
              gesture.current = null
            }}
            onPointerCancel={end}
            onPointerDown={event => begin(event)}
            onPointerMove={move}
            onPointerUp={end}
            ref={svg}
            style={{ display: 'block', minHeight: 260, maxHeight: '65vh', touchAction: 'none', userSelect: 'none' }}
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            width="100%"
          >
            <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
              <g aria-hidden="true" data-part="memory-graph-edges" fill="none" stroke="var(--ui-stroke-secondary)">
                {visibleEdges.map(edge => {
                  const a = positions[edge.source],
                    b = positions[edge.target]

                  if (!a || !b) {return null}

                  return edge.source === edge.target ? (
                    <circle cx={a.x + 12} cy={a.y - 12} key={`${edge.source}:${edge.target}`} r="15" />
                  ) : (
                    <line key={`${edge.source}:${edge.target}`} x1={a.x} x2={b.x} y1={a.y} y2={b.y} />
                  )
                })}
              </g>
              {visibleNodes.map(node => {
                const p = positions[node.id] ?? initialPositions[node.id]

                if (!p) {return null}

                return (
                  <g
                    aria-label={node.missing ? copy.missingLabel(node.title) : copy.openLabel(node.title)}
                    aria-pressed={node.missing ? undefined : node.id === selectedId}
                    data-missing={node.missing || undefined}
                    data-part="memory-graph-node"
                    data-selected={node.id === selectedId || undefined}
                    key={node.id}
                    onClick={event => {
                      if (event.detail === 0) {onSelect(node.id)}
                    }}
                    onKeyDown={event => keyboard(event, node.id)}
                    onPointerDown={event => begin(event, node.id)}
                    role="button"
                    style={{ cursor: 'pointer' }}
                    tabIndex={0}
                    transform={`translate(${p.x} ${p.y})`}
                  >
                    <title>
                      {node.title}
                      {node.missing ? ` (${copy.missingSuffix})` : ''}
                    </title>
                    <circle
                      fill={node.missing ? 'none' : 'currentColor'}
                      r={(node.id === selectedId ? (large ? 7 : 13) : (large ? 4.5 : 9)) * ink}
                      stroke="currentColor"
                      strokeDasharray={node.missing ? '3 3' : undefined}
                      strokeWidth={(node.id === selectedId ? 3 : 1.5) * ink}
                    />
                    {(!labelled || labelled.has(node.id)) && (
                      <text fill="currentColor" fontSize={(large ? 11 : 12) * ink} textAnchor="middle" y={(large ? 18 : 27) * ink}>
                        {node.title.length > 32 ? `${node.title.slice(0, 31)}…` : node.title}
                      </text>
                    )}
                  </g>
                )
              })}
            </g>
          </svg>
          <details data-part="memory-graph-list">
            <summary>{copy.details}</summary>
            <ul>
              {visibleNodes.map(node => (
                <li key={node.id}>
                  <Button
                    aria-current={selectedId === node.id ? 'true' : undefined}
                    onClick={() => onSelect(node.id)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    {node.title}
                    {node.missing ? ` — ${copy.missingSuffix}` : ''}
                  </Button>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  )
}
