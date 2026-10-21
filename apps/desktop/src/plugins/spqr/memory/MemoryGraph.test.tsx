import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_MEMORY_GRAPH_COPY, MemoryGraph } from './MemoryGraph'
import type { MemoryGraphCopy } from './MemoryGraph'
import type { MemoryNote } from './types'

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

  if (!details) {throw new Error('Map list is missing')}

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

  it('fits a single real note at a readable bounded scale without adding sample notes', () => {
    render(<MemoryGraph copy={copy} notes={[notes[1]]} onSelect={vi.fn()} selectedId="b" />)
    const canvas = screen.getByLabelText(copy.canvasLabel)
    expect(within(canvas).getAllByRole('button')).toHaveLength(1)
    expect(within(canvas).getByRole('button', { name: 'Read Beta' })).toBeTruthy()
    expect(stageTransform()).toContain('scale(2.5)')
  })

  it('does not enable a selection-based filter without a selected note', () => {
    render(<MemoryGraph copy={copy} notes={notes} onSelect={vi.fn()} selectedId={null} />)
    expect((screen.getByRole('checkbox', { name: copy.neighbors }) as HTMLInputElement).disabled).toBe(true)
  })
})
