import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createWorkflowLayout, plugWorkflowVine, unplugWorkflowVine } from '../workflow/layout'
import { EMPERORS } from './emperors'
import { Throne } from './Throne'
import type { BridgeAgent } from './types'

const agent: BridgeAgent = { id: 'worker', adapter: 'command', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] }
const text = { model: 'Model', emperor: 'Emperor', giveTask: 'Give task', ready: 'Ready', idle: 'Idle', dragHint: 'Drag a vine' }

function setup() {
  let layout = createWorkflowLayout(4)
  layout = { ...layout, positions: { ...layout.positions,
    delegator: { ...layout.positions.delegator!, occupant: { slot: 'caesar', agentId: 'worker' } },
    'position-2': { ...layout.positions['position-2']!, occupant: { slot: 'caesar', agentId: 'worker' } }
  } }
  layout = plugWorkflowVine(layout, 'a', 'delegator', 'position-2')
  layout = plugWorkflowVine(layout, 'b', 'delegator', 'position-3')
  const props = { agents: [{ ...agent, slot: 'caesar' }], layout, emperor: EMPERORS[0], crowned: true, active: null,
    onEmperor: vi.fn(), onAddVine: vi.fn(), onMoveVine: vi.fn(), onCutVine: vi.fn(), onMovePosition: vi.fn(), onTidy: vi.fn(), onGiveTask: vi.fn(), text }
  const view = render(<Throne {...props} />)
  return { ...props, view }
}

afterEach(cleanup)

describe('Throne workflow graph', () => {
  it('renders the Delegator and all positions with independent vines', () => {
    const { view } = setup()
    expect(view.container.querySelectorAll('[data-throne-square]')).toHaveLength(4)
    expect(view.container.querySelectorAll('.throne-vine-hit')).toHaveLength(2)
    expect(view.container.querySelector('[data-throne-square="delegator"] strong')?.textContent).toContain('worker')
  })

  it('cuts only the clicked vine and keeps disconnected positions visible but disabled', () => {
    const { layout, onCutVine, onGiveTask, view, ...props } = setup()
    fireEvent.click(within(document.querySelector('[data-throne-square="position-2"]')!).getByRole('button', { name: 'Give task' }))
    expect(onGiveTask).toHaveBeenCalledWith('position-2')
    expect((within(document.querySelector('[data-throne-square="position-4"]')!).getByRole('button', { name: 'Give task' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Cut the vine to Adiutor II' }))
    expect(onCutVine).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'Cut the vine to Adiutor II' })[1]!)
    expect(onCutVine).toHaveBeenCalledWith('a')
    view.rerender(<Throne {...props} layout={unplugWorkflowVine(layout, 'a')} onCutVine={onCutVine} onGiveTask={onGiveTask} />)
    expect(document.querySelector('[data-throne-square="position-2"]')).toBeTruthy()
    expect((within(document.querySelector('[data-throne-square="position-2"]')!).getByRole('button', { name: 'Give task' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('the Imperator takes a task too, and a chain of vines keeps positions connected', () => {
    const { layout, onGiveTask, view, ...props } = setup()
    fireEvent.click(within(document.querySelector('[data-throne-square="delegator"]')!).getByRole('button', { name: 'Give task' }))
    expect(onGiveTask).toHaveBeenCalledWith('delegator')
    const chained = {
      ...layout,
      positions: { ...layout.positions, 'position-4': { ...layout.positions['position-4']!, occupant: { slot: 'caesar', agentId: 'worker' } } },
      vines: { ...layout.vines, chain: { id: 'chain', fromPositionId: 'position-2', toPositionId: 'position-4' } }
    }
    view.rerender(<Throne {...props} layout={chained} onGiveTask={onGiveTask} />)
    expect((within(document.querySelector('[data-throne-square="position-4"]')!).getByRole('button', { name: 'Give task' }) as HTMLButtonElement).disabled).toBe(false)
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
