import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createWorkflowLayout, plugWorkflowVine, unplugWorkflowVine } from '../workflow/layout'
import { EMPERORS } from './emperors'
import { Throne } from './Throne'
import type { BridgeAgent } from './types'

const agent: BridgeAgent = { id: 'worker', adapter: 'command', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] }
const text = { emperor: 'Emperor', ready: 'Ready', idle: 'Idle', dragHint: 'Drag a vine' }

function setup() {
  let layout = createWorkflowLayout(4)
  layout = { ...layout, positions: { ...layout.positions,
    delegator: { ...layout.positions.delegator!, occupant: { slot: 'caesar', agentId: 'worker' } },
    'position-2': { ...layout.positions['position-2']!, occupant: { slot: 'caesar', agentId: 'worker' } }
  } }
  layout = plugWorkflowVine(layout, 'a', 'delegator', 'position-2')
  layout = plugWorkflowVine(layout, 'b', 'delegator', 'position-3')
  const props = { agents: [{ ...agent, slot: 'caesar' }], layout, emperor: EMPERORS[0], crowned: true, active: null,
    onEmperor: vi.fn(), onAddVine: vi.fn(), onMoveVine: vi.fn(), onCutVine: vi.fn(), onMovePosition: vi.fn(), onTidy: vi.fn(), onSelect: vi.fn(), onAssign: vi.fn(), onRemove: vi.fn(),
    occupantChoices: () => [{ value: 'agent\0caesar\0worker', label: 'worker' }],
    occupantValue: (id: string) => layout.positions[id]?.occupant ? 'agent\0caesar\0worker' : '', text }
  const view = render(<Throne {...props} />)
  return { ...props, view }
}

afterEach(cleanup)

describe('Throne workflow graph', () => {
  it('renders the Delegator and all positions with independent vines', () => {
    const { view } = setup()
    expect(view.container.querySelectorAll('[data-throne-square]')).toHaveLength(4)
    expect(view.container.querySelectorAll('.throne-vine-hit')).toHaveLength(2)
    expect(screen.getByRole('combobox', { name: 'Legatus agent' })).toBeTruthy()
  })

  it('cuts only the clicked vine and keeps disconnected positions visible', () => {
    const { layout, onCutVine, view, ...props } = setup()
    expect(within(document.querySelector('[data-throne-square="position-2"]')!).getByText('Ready')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cut the vine to Adiutor II' }))
    expect(onCutVine).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'Cut the vine to Adiutor II' })[1]!)
    expect(onCutVine).toHaveBeenCalledWith('a')
    view.rerender(<Throne {...props} layout={unplugWorkflowVine(layout, 'a')} onCutVine={onCutVine} />)
    expect(within(document.querySelector('[data-throne-square="position-2"]')!).getByText('not connected')).toBeTruthy()
  })

  it('each tile picks its own agent, Adiutors can be removed, and the Legatus cannot', () => {
    const { onAssign, onRemove } = setup()
    expect((screen.getByRole('combobox', { name: 'Legatus agent' }) as HTMLSelectElement).value).toBe('agent\0caesar\0worker')
    fireEvent.change(screen.getByRole('combobox', { name: 'Adiutor III agent' }), { target: { value: 'agent\0caesar\0worker' } })
    expect(onAssign).toHaveBeenCalledWith('position-3', 'agent\0caesar\0worker')
    fireEvent.click(screen.getByRole('button', { name: 'Remove Adiutor III' }))
    expect(onRemove).toHaveBeenCalledWith('position-3')
    expect(screen.queryByRole('button', { name: 'Remove Legatus' })).toBeNull()
  })

  it('a click (not a drag) on a tile chooses it for the next order; so does Enter', () => {
    const { onSelect, onMovePosition } = setup()
    const tile = document.querySelector('[data-throne-square="position-2"]')!
    const stage = document.querySelector('.throne-stage')!
    fireEvent.pointerDown(tile, { pointerId: 3, clientX: 90, clientY: 410 })
    fireEvent.pointerUp(stage, { pointerId: 3, clientX: 91, clientY: 411 })
    expect(onSelect).toHaveBeenCalledWith('position-2')
    expect(onMovePosition).not.toHaveBeenCalled()
    fireEvent.keyDown(document.querySelector('[data-throne-square="delegator"]')!, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith('delegator')
  })

  it('can start a new vine from a square that already has an incoming vine', () => {
    const { onAddVine } = setup()
    const destination = document.querySelector('[data-throne-input="position-4"]')!
    document.elementsFromPoint = () => [destination]
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Adiutor II outgoing vine port' }), { pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerUp(document.querySelector('.throne-stage')!, { pointerId: 1, clientX: 100, clientY: 100 })
    expect(onAddVine).toHaveBeenCalledWith('position-2', 'position-4')
  })

  it('does not start a vine from an empty incoming socket', () => {
    const { onAddVine } = setup()
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Adiutor IV incoming vine port' }), { pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerUp(document.querySelector('.throne-stage')!, { pointerId: 1, clientX: 100, clientY: 100 })
    expect(onAddVine).not.toHaveBeenCalled()
  })

  it('nudges a focused tile by one grid step and tidies', () => {
    const { onMovePosition, onTidy } = setup()
    const tile = document.querySelector('[data-throne-square="position-2"]')!
    fireEvent.keyDown(tile, { key: 'ArrowRight' })
    expect(onMovePosition).toHaveBeenCalledWith('position-2', { x: 120, y: 540 })
    fireEvent.click(screen.getByRole('button', { name: 'Tidy' }))
    expect(onTidy).toHaveBeenCalled()
  })

  it('moves a body freely and persists it once on drop', () => {
    const { onMovePosition } = setup()
    const tile = document.querySelector('[data-throne-square="position-2"]')!
    const stage = document.querySelector('.throne-stage')!
    fireEvent.pointerDown(tile, { pointerId: 2, clientX: 90, clientY: 410 })
    fireEvent.pointerMove(stage, { pointerId: 2, clientX: 153, clientY: 474 })
    expect(onMovePosition).not.toHaveBeenCalled()
    fireEvent.pointerUp(stage, { pointerId: 2, clientX: 153, clientY: 474 })
    expect(onMovePosition).toHaveBeenCalledWith('position-2', { x: 163, y: 604 })
  })

  it('attaches vines to the visible output and input ports', () => {
    const { view } = setup()
    const paths = Array.from(view.container.querySelectorAll('.throne-vine-stem')).map(path => path.getAttribute('d'))

    expect(paths).toContain('M440,456 C310,456 310,540 180,540')
    expect(paths).toContain('M440,456 C440,528 360,468 360,540')
  })

  it('accepts a vine only on an input port, not the node body', () => {
    const { onAddVine } = setup()
    const body = document.querySelector('[data-throne-square="position-4"]')!
    document.elementsFromPoint = () => [body]
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Adiutor II outgoing vine port' }), { pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerUp(document.querySelector('.throne-stage')!, { pointerId: 1, clientX: 100, clientY: 100 })

    expect(onAddVine).not.toHaveBeenCalled()
  })
})
