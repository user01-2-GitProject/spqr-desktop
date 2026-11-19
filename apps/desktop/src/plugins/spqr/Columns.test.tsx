// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { FeynmanColumn, LibraryColumn } from './Columns'

vi.mock('@hermes/plugin-sdk', async () => ({
  ...(await vi.importActual('@/components/ui/button'))
}))

vi.mock('./FeynmanTerminal', () => ({
  FeynmanTerminal: () => <div data-testid="feynman-terminal">Feynman terminal</div>
}))

afterEach(() => {
  cleanup()
  delete (window as unknown as { spqrDesktop?: unknown }).spqrDesktop
})

describe('the far-edge Library and Feynman windows', () => {
  it('shows the interactive Library graph without the terminal', async () => {
    ;(window as unknown as { spqrDesktop: unknown }).spqrDesktop = {
      library: {
        list: vi.fn(async () => ({
          directory: '/library',
          notes: [
            { id: 'alpha.md', title: 'Alpha', content: '[[Beta]]', revision: '1', updatedAt: '' },
            { id: 'beta.md', title: 'Beta', content: '', revision: '1', updatedAt: '' }
          ],
          truncated: false
        }))
      }
    }

    const { container } = render(<LibraryColumn />)

    expect(container.querySelector('[data-slot="spqr_library"]')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Library of Alexandria' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Varro' })).toBeNull()
    expect(screen.queryByTestId('feynman-terminal')).toBeNull()

    const alpha = await screen.findByRole('button', { name: 'Open Alpha' })
    fireEvent.click(alpha)
    expect((await screen.findByRole('article', { name: 'Read Alpha' })).textContent).toContain('[[Beta]]')
    expect(screen.queryByText(/Burn|Delete|Edit/)).toBeNull()
  })

  it('shows the Feynman terminal without the Library', () => {
    const { container } = render(<FeynmanColumn />)

    expect(container.querySelector('[data-slot="spqr_feynman"]')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Varro' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Library of Alexandria' })).toBeNull()
    expect(screen.getByTestId('feynman-terminal')).toBeTruthy()
  })

  it('waits for the Library read before offering setup and reports a capped result', async () => {
    let resolve!: (value: { directory: string; notes: []; truncated: boolean }) => void
    const list = vi.fn(() => new Promise<{ directory: string; notes: []; truncated: boolean }>(done => {resolve = done}))
    ;(window as unknown as { spqrDesktop: unknown }).spqrDesktop = { library: { list } }

    render(<LibraryColumn />)

    expect(screen.getByRole('status').textContent).toContain('Reading the Library')
    expect(screen.queryByRole('button', { name: 'Choose Library folder' })).toBeNull()

    await act(async () => resolve({ directory: '/library', notes: [], truncated: true }))

    expect(await screen.findByText('Showing the first notes returned by the Library.')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })

  // Jimmy (2026-11-19): "need an easy way to reset which vault".
  it('names the open vault and changes it in one click, telling the other map to re-read', async () => {
    const list = vi.fn(async () => ({ directory: '/home/jimmy/Library of Alexandria', notes: [], truncated: false }))
    const chooseFolder = vi.fn(async () => '/home/jimmy/Other Vault')
    const setLibraryPath = vi.fn(async () => ({ ok: true }))
    const changed = vi.fn()
    window.addEventListener('spqr:library-changed', changed)
    ;(window as unknown as { spqrDesktop: unknown }).spqrDesktop = { library: { list }, setup: { chooseFolder, setLibraryPath } }

    render(<LibraryColumn />)

    expect(await screen.findByText('Library of Alexandria')).toBeTruthy()
    await act(async () => {fireEvent.click(screen.getByRole('button', { name: 'Change vault…' }))})

    expect(chooseFolder).toHaveBeenCalledWith('library')
    expect(setLibraryPath).toHaveBeenCalledWith('/home/jimmy/Other Vault')
    expect(changed).toHaveBeenCalledTimes(1)
    expect(list).toHaveBeenCalledTimes(2)
    window.removeEventListener('spqr:library-changed', changed)
  })
})
