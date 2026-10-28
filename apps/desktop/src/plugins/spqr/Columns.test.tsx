// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ChatsColumn } from './Columns'

const navigate = vi.hoisted(() => vi.fn())

vi.mock('@hermes/plugin-sdk', async () => ({
  ...(await vi.importActual('@/components/ui/button')),
  host: { navigate }
}))

vi.mock('./FeynmanTerminal', () => ({
  FeynmanTerminal: () => <div data-testid="feynman-terminal">Feynman terminal</div>
}))

afterEach(() => {
  cleanup()
  navigate.mockReset()
  delete (window as unknown as { hermesDesktop?: unknown }).hermesDesktop
})

describe('furthest-right Library and Feynman column', () => {
  it('stacks the interactive Library graph above the Feynman terminal', async () => {
    ;(window as unknown as { hermesDesktop: unknown }).hermesDesktop = {
      sharedMemory: {
        list: vi.fn(async () => ({
          notes: [
            { id: 'alpha', title: 'Alpha', content: '[[Beta]]', revision: '1', updatedAt: '' },
            { id: 'beta', title: 'Beta', content: '', revision: '1', updatedAt: '' }
          ]
        }))
      }
    }

    const { container } = render(<ChatsColumn />)
    const sections = container.querySelectorAll(':scope > [data-slot="spqr_chats"] > section')

    expect(sections).toHaveLength(2)
    expect(sections[0]?.classList.contains('spqr-chats-map')).toBe(true)
    expect(sections[1]?.classList.contains('spqr-chats-feynman')).toBe(true)
    expect(screen.getByRole('heading', { name: 'Library of Alexandria' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Feynman' })).toBeTruthy()
    expect(screen.getByTestId('feynman-terminal')).toBeTruthy()

    const alpha = await screen.findByRole('button', { name: 'Open Alpha' })
    fireEvent.click(alpha)
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/shared-memory'))
  })
})
