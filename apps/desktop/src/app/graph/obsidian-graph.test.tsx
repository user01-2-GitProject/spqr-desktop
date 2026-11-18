// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LibraryApi, SetupApi, SetupStatus } from '@/plugins/spqr/setup-api'

import { ObsidianGraph } from './obsidian-graph'

const notes = [
  { id: 'alpha.md', title: 'Alpha', content: 'Linked to [[Beta]]', revision: 'a', updatedAt: '' },
  { id: 'beta.md', title: 'Beta', content: '', revision: 'b', updatedAt: '' }
]

afterEach(cleanup)

describe('ObsidianGraph Library source', () => {
  it('maps Library notes and opens a read-only preview', async () => {
    const api: LibraryApi = { list: vi.fn(async () => ({ directory: '/library', notes, truncated: false })) }

    render(<ObsidianGraph api={api} />)

    const alpha = await screen.findByRole('button', { name: 'Open Alpha' })
    expect(screen.getByRole('button', { name: 'Open Beta' })).toBeTruthy()
    fireEvent.click(alpha)
    expect((await screen.findByRole('article', { name: 'Read Alpha' })).textContent).toContain('Linked to [[Beta]]')
  })

  it('chooses an unset Library folder and refreshes from the read-only API', async () => {
    const list = vi.fn()
      .mockResolvedValueOnce({ directory: null, notes: [], truncated: false })
      .mockResolvedValueOnce({ directory: '/chosen', notes, truncated: false })
    const api: LibraryApi = { list }
    const setup = {
      chooseFolder: vi.fn(async () => '/chosen'),
      setLibraryPath: vi.fn(async () => ({ ok: true, status: {} as SetupStatus }))
    } as unknown as SetupApi

    render(<ObsidianGraph api={api} setup={setup} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Choose Library folder' }))
    expect(await screen.findByRole('button', { name: 'Open Alpha' })).toBeTruthy()
    expect(setup.chooseFolder).toHaveBeenCalledWith('library')
    expect(setup.setLibraryPath).toHaveBeenCalledWith('/chosen')
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('does nothing when folder selection is cancelled', async () => {
    const list = vi.fn(async () => ({ directory: null, notes: [], truncated: false }))
    const setup = {
      chooseFolder: vi.fn(async () => null),
      setLibraryPath: vi.fn()
    } as unknown as SetupApi

    render(<ObsidianGraph api={{ list }} setup={setup} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Choose Library folder' }))
    expect(setup.setLibraryPath).not.toHaveBeenCalled()
    expect(list).toHaveBeenCalledTimes(1)
  })
})
