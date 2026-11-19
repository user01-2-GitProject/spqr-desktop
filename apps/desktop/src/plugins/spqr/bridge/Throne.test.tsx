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
    // Jimmy (2026-11-19): "grapevines one click on and one click off".
    fireEvent.click(screen.getByRole('button', { name: 'Remove the vine to Adiutor II' }))
    expect(onCutVine).toHaveBeenCalledTimes(1)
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
    fireEvent.pointerMove(document.querySelector('.throne-stage')!, { pointerId: 1, clientX: 100, clientY: 100 })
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
    expect(onMovePosition).toHaveBeenCalledWith('position-2', { x: 82, y: 410 })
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
    expect(onMovePosition).toHaveBeenCalledWith('position-2', { x: 125, y: 474 })
  })

  it('attaches vines to the visible output and input ports', () => {
    const { view } = setup()
    const paths = Array.from(view.container.querySelectorAll('.throne-vine:not([data-emperor]) .throne-vine-stem')).map(path => path.getAttribute('d')!)

    // From the Legatus' lower dot (308+72, 270+64) to each Adiutor's upper dot.
    expect(paths.some(d => d.startsWith('M380,334') && d.endsWith('134,410'))).toBe(true)
    expect(paths.some(d => d.startsWith('M380,334') && d.endsWith('298,410'))).toBe(true)
  })

  it('accepts a vine only on an input port, not the node body', () => {
    const { onAddVine } = setup()
    const body = document.querySelector('[data-throne-square="position-4"]')!
    document.elementsFromPoint = () => [body]
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Adiutor II outgoing vine port' }), { pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(document.querySelector('.throne-stage')!, { pointerId: 1, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(document.querySelector('.throne-stage')!, { pointerId: 1, clientX: 100, clientY: 100 })

    expect(onAddVine).not.toHaveBeenCalled()
  })

  it('connects with one click on a lower dot and one on another tile', () => {
    const { onAddVine } = setup()
    const source = screen.getByRole('button', { name: 'Adiutor II outgoing vine port' })
    fireEvent.click(source)
    expect(source.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Adiutor IV incoming vine port' }))
    expect(onAddVine).toHaveBeenCalledWith('position-2', 'position-4')
    expect(source.getAttribute('aria-pressed')).toBe('false')

    // The whole tile is a target too, and a picked-up vine can be dropped with Escape.
    fireEvent.click(screen.getByRole('button', { name: 'Adiutor III outgoing vine port' }))
    const tile = document.querySelector('[data-throne-square="position-4"]')!
    const stage = document.querySelector('.throne-stage')!
    fireEvent.pointerDown(tile, { pointerId: 4, clientX: 400, clientY: 420 })
    fireEvent.pointerUp(stage, { pointerId: 4, clientX: 400, clientY: 420 })
    expect(onAddVine).toHaveBeenLastCalledWith('position-3', 'position-4')

    fireEvent.click(screen.getByRole('button', { name: 'Adiutor II outgoing vine port' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Adiutor IV incoming vine port' }))
    expect(onAddVine).toHaveBeenCalledTimes(2)
  })

  it('finishes a picked-up connection with Enter, and an interrupted touch drops it', () => {
    const { onAddVine, onSelect } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Adiutor II outgoing vine port' }))
    fireEvent.keyDown(document.querySelector('[data-throne-square="position-4"]')!, { key: 'Enter' })
    expect(onAddVine).toHaveBeenCalledWith('position-2', 'position-4')
    expect(onSelect).not.toHaveBeenCalled()

    const source = screen.getByRole('button', { name: 'Adiutor III outgoing vine port' })
    fireEvent.click(source)
    fireEvent.pointerCancel(document.querySelector('.throne-stage')!, { pointerId: 9 })
    expect(source.getAttribute('aria-pressed')).toBe('false')
  })

  it('treats a small jitter as a click even when zoomed out', () => {
    localStorage.setItem('spqr:praetorium-zoom:v1', '0.5')
    const { onAddVine, onMoveVine } = setup()
    const port = screen.getByRole('button', { name: 'Adiutor II outgoing vine port' })
    const stage = document.querySelector('.throne-stage')!
    // 3 screen pixels = 6 stage pixels at 50%: still a click, not a drag.
    fireEvent.pointerDown(port, { pointerId: 5, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(stage, { pointerId: 5, clientX: 13, clientY: 10 })
    fireEvent.pointerUp(stage, { pointerId: 5, clientX: 13, clientY: 10 })
    fireEvent.click(port)
    expect(port.getAttribute('aria-pressed')).toBe('true')
    expect(onAddVine).not.toHaveBeenCalled()
    expect(onMoveVine).not.toHaveBeenCalled()
    localStorage.removeItem('spqr:praetorium-zoom:v1')
  })

  it('draws a vine from the emperor down to the Legatus', () => {
    const { view } = setup()
    const emperorVine = view.container.querySelector('.throne-vine[data-emperor]')
    expect(emperorVine).toBeTruthy()
    // Decorative only: the Legatus is where orders start, so nothing to click or cut.
    expect(emperorVine!.querySelector('.throne-vine-hit')).toBeNull()
    expect(emperorVine!.querySelector('.throne-vine-stem')!.getAttribute('d')!.endsWith('380,270')).toBe(true)
  })

  it('zooms only when asked, within limits, and remembers the setting', () => {
    localStorage.removeItem('spqr:praetorium-zoom:v1')
    setup()
    const stage = document.querySelector<HTMLElement>('.throne-stage')!
    expect(stage.style.transform).toBe('scale(1)')
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(stage.style.transform).toBe('scale(1.1)')
    expect(screen.getByText('110%')).toBeTruthy()
    expect(localStorage.getItem('spqr:praetorium-zoom:v1')).toBe('1.1')
    for (let i = 0; i < 10; i++) {fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))}
    expect(stage.style.transform).toBe('scale(0.5)')
    expect((screen.getByRole('button', { name: 'Zoom out' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(stage.style.transform).toBe('scale(1)')
    localStorage.removeItem('spqr:praetorium-zoom:v1')
  })
})
