import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { EMPERORS } from './emperors'
import { Throne } from './Throne'
import type { BridgeAgent } from './types'

const agent = (id: string, enabled = true): BridgeAgent => ({
  id,
  adapter: 'command',
  enabled,
  access_modes: ['read_only'],
  write_possible_with_grant: false,
  description: '',
  limitations: []
})

const text = { model: 'Model', emperor: 'Emperor', giveTask: 'Give task', ready: 'Ready', idle: 'Idle', dragHint: 'Drag a vine' }

function setup(overrides: Partial<Parameters<typeof Throne>[0]> = {}) {
  const props = {
    agents: [agent('omp'), agent('crush'), agent('codex', false)],
    body: ['crush', 'codex'],
    emperor: EMPERORS[0],
    crowned: true,
    slots: ['claude', 'codex'],
    brain: 'claude',
    active: null,
    onBrain: vi.fn(),
    onEmperor: vi.fn(),
    onBody: vi.fn(),
    onGiveTask: vi.fn(),
    text,
    ...overrides
  }

  const view = render(<Throne {...props} />)

  return { ...props, view }
}

const square = (container: HTMLElement, id: string) => container.querySelector(`[data-throne-square="${id}"]`) as HTMLElement

afterEach(cleanup)

describe('Throne', () => {
  it('lists vined squares first, numbered from II in vine order, free squares after', () => {
    const { view } = setup()
    const order = [...view.container.querySelectorAll('[data-throne-square]')].map(el => el.getAttribute('data-throne-square'))

    expect(order).toEqual(['crush', 'codex', 'omp'])
    expect(within(square(view.container, 'crush')).getByText('II')).toBeTruthy()
    expect(within(square(view.container, 'codex')).getByText('III')).toBeTruthy()
    expect(within(square(view.container, 'omp')).getByText('·')).toBeTruthy()
  })

  it('offers Give task only on vined squares, and only when that agent is ready', () => {
    const { view, onGiveTask } = setup()

    expect(within(square(view.container, 'omp')).queryByRole('button', { name: 'Give task' })).toBeNull()
    const codexGive = within(square(view.container, 'codex')).getByRole('button', { name: 'Give task' }) as HTMLButtonElement

    expect(codexGive.disabled).toBe(true)
    fireEvent.click(within(square(view.container, 'crush')).getByRole('button', { name: 'Give task' }))
    expect(onGiveTask).toHaveBeenCalledWith(0)
  })

  it('marks the square that is working right now', () => {
    const { view } = setup({ active: 1 })

    expect(square(view.container, 'codex').getAttribute('data-active')).toBe('true')
    expect(square(view.container, 'crush').hasAttribute('data-active')).toBe(false)
  })

  it('shows the emperor as a silhouette until a model crowns him', () => {
    const emperor = EMPERORS[0]
    const { view } = setup({ crowned: false })

    expect(view.container.querySelector('.throne')?.hasAttribute('data-crowned')).toBe(false)
    expect(view.container.querySelector('.throne-name')?.textContent).toBe(emperor.name)
    expect(view.container.querySelector('.throne-title')?.textContent).toBe(emperor.title)
  })

  it('passes emperor and model choices up', () => {
    const { onEmperor, onBrain } = setup()

    fireEvent.change(screen.getByLabelText('Emperor'), { target: { value: EMPERORS[1].id } })
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'codex' } })
    expect(onEmperor).toHaveBeenCalledWith(EMPERORS[1].id)
    expect(onBrain).toHaveBeenCalledWith('codex')
  })
})
