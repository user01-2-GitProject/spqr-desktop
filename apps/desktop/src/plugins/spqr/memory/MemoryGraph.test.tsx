import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_MEMORY_GRAPH_COPY, MemoryGraph } from './MemoryGraph'
import type { MemoryGraphCopy } from './MemoryGraph'
import type { MemoryNote } from './types'

vi.mock('@hermes/plugin-sdk', () => vi.importActual('@/components/ui/button'))

const copy: MemoryGraphCopy = {
  ...DEFAULT_MEMORY_GRAPH_COPY,
  graphLabel: 'Library map',
  canvasLabel: 'Connections canvas',
  details: 'Browse map nodes',
  zoomIn: 'Enlarge map',
  zoomOut: 'Shrink map',
  reset: 'Restore map',
  neighbors: 'Only nearby notes',
  openLabel: title => `Read ${title}`,
  missingLabel: title => `Draft ${title}`
}

const notes: MemoryNote[] = [
  { id: 'a', title: 'Alpha', content: '[[Beta]] [[Absent]]', updatedAt: '', revision: '1' },
  { id: 'b', title: 'Beta', content: '', updatedAt: '', revision: '1' },
  { id: 'c', title: 'Unconnected', content: '', updatedAt: '', revision: '1' }
]

afterEach(cleanup)

function stageTransform(): string | null {
  return screen.getByLabelText(copy.canvasLabel).firstElementChild?.getAttribute('transform') ?? null
}

function openList() {
  fireEvent.click(screen.getByText(copy.details))
  const details = screen.getByText(copy.details).closest('details')

  if (!details) {
    throw new Error('Map list is missing')
  }

  return within(details)
}

describe('memory graph interactions', () => {
  it('opens the same real note through keyboard selection and the accessible list', () => {
    const onSelect = vi.fn()
    render(<MemoryGraph copy={copy} notes={notes} onSelect={onSelect} selectedId="a" />)
    const node = screen.getByRole('button', { name: 'Read Beta' })
    node.focus()
    fireEvent.keyDown(node, { key: 'Enter' })
    expect(onSelect).toHaveBeenLastCalledWith('b')
    fireEvent.keyDown(node, { key: ' ' })
    expect(onSelect).toHaveBeenCalledTimes(2)
    fireEvent.click(openList().getByRole('button', { name: 'Beta' }))
    expect(onSelect.mock.calls).toEqual([['b'], ['b'], ['b']])
  })

  it('passes an unresolved target to the parent without inventing or saving a note', () => {
    const onSelect = vi.fn()
    render(<MemoryGraph copy={copy} notes={notes} onSelect={onSelect} selectedId={null} />)
    const missingNode = screen.getByRole('button', { name: 'Draft Absent' })
    fireEvent.keyDown(missingNode, { key: 'Enter' })
    expect(onSelect).toHaveBeenLastCalledWith('missing:absent')
    fireEvent.click(openList().getByRole('button', { name: `Absent — ${copy.missingSuffix}` }))
    expect(onSelect.mock.calls).toEqual([['missing:absent'], ['missing:absent']])
    expect(notes).toHaveLength(3)
  })

  it('filters to inbound and outbound neighbors then restores unrelated notes', () => {
    render(<MemoryGraph copy={copy} notes={notes} onSelect={vi.fn()} selectedId="b" />)
    expect(screen.getByRole('button', { name: 'Read Unconnected' })).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: copy.neighbors }))
    expect(screen.getByRole('button', { name: 'Read Beta' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Read Alpha' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Read Unconnected' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Draft Absent' })).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: copy.neighbors }))
    expect(screen.getByRole('button', { name: 'Read Unconnected' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Draft Absent' })).toBeTruthy()
  })

  it('zooms using named controls and reset restores the fitted initial viewport', () => {
    render(<MemoryGraph copy={copy} notes={notes} onSelect={vi.fn()} selectedId="a" />)
    const original = stageTransform()
    expect(original).not.toBeNull()
    const fittedScale = Number(/scale\(([^)]+)\)/.exec(original ?? '')?.[1])
    expect(fittedScale).toBeGreaterThanOrEqual(0.2)
    expect(fittedScale).not.toBe(1)
    expect(fittedScale).toBeLessThanOrEqual(2.5)
    fireEvent.click(screen.getByRole('button', { name: copy.zoomIn }))
    expect(stageTransform()).not.toBe(original)
    const enlarged = stageTransform()
    fireEvent.click(screen.getByRole('button', { name: copy.zoomOut }))
    expect(stageTransform()).not.toBe(enlarged)
    fireEvent.click(screen.getByRole('button', { name: copy.zoomIn }))
    fireEvent.click(screen.getByRole('button', { name: copy.reset }))
    expect(stageTransform()).toBe(original)
  })

  it('preserves zoom and dragged nodes when a refresh returns the same connections', () => {
    const onSelect = vi.fn()
    const { rerender } = render(<MemoryGraph copy={copy} notes={notes} onSelect={onSelect} selectedId="a" />)
    const canvas = screen.getByLabelText(copy.canvasLabel)
    const node = screen.getByRole('button', { name: 'Read Alpha' })
    const originalPosition = node.getAttribute('transform')
    Object.defineProperties(canvas, {
      getScreenCTM: { value: () => ({ inverse: () => ({}) }) },
      setPointerCapture: { value: vi.fn() },
      hasPointerCapture: { value: () => false }
    })
    vi.stubGlobal(
      'DOMPoint',
      class {
        constructor(
          public x: number,
          public y: number
        ) {}
        matrixTransform() {
          return this
        }
      }
    )

    try {
      fireEvent.click(screen.getByRole('button', { name: copy.zoomIn }))
      const camera = stageTransform()

      const pointer = (type: string, x: number, y: number) =>
        Object.assign(new Event(type, { bubbles: true }), {
          button: 0,
          pointerId: 1,
          clientX: x,
          clientY: y
        })

      fireEvent(node, pointer('pointerdown', 100, 100))
      fireEvent(canvas, pointer('pointermove', 170, 140))
      fireEvent(canvas, pointer('pointerup', 170, 140))
      const draggedPosition = node.getAttribute('transform')
      expect(draggedPosition).not.toBe(originalPosition)
      rerender(
        <MemoryGraph
          copy={copy}
          notes={notes.map(note => ({ ...note, revision: 'refreshed' })).reverse()}
          onSelect={onSelect}
          selectedId="a"
        />
      )
      expect(stageTransform()).toBe(camera)
      expect(screen.getByRole('button', { name: 'Read Alpha' }).getAttribute('transform')).toBe(draggedPosition)
      expect(onSelect).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('fits a single real note at a readable bounded scale without adding sample notes', () => {
    render(<MemoryGraph copy={copy} notes={[notes[1]]} onSelect={vi.fn()} selectedId="b" />)
    const canvas = screen.getByLabelText(copy.canvasLabel)
    expect(within(canvas).getAllByRole('button')).toHaveLength(1)
    expect(within(canvas).getByRole('button', { name: 'Read Beta' })).toBeTruthy()
    expect(stageTransform()).toContain('scale(2.5)')
  })

  // Jimmy (2026-11-19): "graph doesnt work" — a 528-note library drew every
  // note on one ring with overlapping labels.
  it('spreads a large library without overlapping notes and labels only the hubs', () => {
    const many: MemoryNote[] = Array.from({ length: 300 }, (_, index) => ({
      id: `n${index}`,
      title: `Note ${index}`,
      content: index > 0 ? `[[Note ${index % 7}]]` : '',
      updatedAt: '',
      revision: '1'
    }))
    render(<MemoryGraph copy={copy} notes={many} onSelect={vi.fn()} selectedId={null} />)
    const nodes = [...screen.getByLabelText(copy.canvasLabel).querySelectorAll<SVGGElement>('g[role="button"]')]
    const points = nodes.map(node => node.getAttribute('transform')!.match(/translate\(([-\d.]+) ([-\d.]+)\)/)!.slice(1).map(Number))

    expect(points).toHaveLength(300)
    let closest = Infinity
    for (let a = 0; a < points.length; a++) for (let b = a + 1; b < points.length; b++) {
      closest = Math.min(closest, Math.hypot(points[a]![0]! - points[b]![0]!, points[a]![1]! - points[b]![1]!))
    }
    expect(closest).toBeGreaterThan(30)
    // The seven hub notes everyone links to are labelled; most notes are not.
    const labels = nodes.filter(node => node.querySelector('text')).map(node => node.querySelector('text')!.textContent)
    expect(labels).toEqual(expect.arrayContaining(['Note 0', 'Note 1', 'Note 6']))
    expect(labels.length).toBeLessThanOrEqual(24)
  })

  it('does not enable a selection-based filter without a selected note', () => {
    render(<MemoryGraph copy={copy} notes={notes} onSelect={vi.fn()} selectedId={null} />)
    expect((screen.getByRole('checkbox', { name: copy.neighbors }) as HTMLInputElement).disabled).toBe(true)
  })
})
