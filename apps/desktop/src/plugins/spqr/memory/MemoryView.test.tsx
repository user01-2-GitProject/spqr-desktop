import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerMemoryLocales } from './i18n'
import { MemoryView } from './MemoryView'
import type { MemoryApi, MemoryNote } from './types'

vi.mock('@/components/chat/compact-markdown', () => ({
  CompactMarkdown: ({ text }: { text: string }) => <div>{text}</div>
}))

const original: MemoryNote = {
  id: 'one',
  title: 'First',
  content: 'A shared [[Second]] note',
  updatedAt: '2026-10-21',
  revision: 'rev1'
}

let dispose: () => void
beforeEach(() => {
  sessionStorage.clear()
  dispose = registerMemoryLocales()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})
afterEach(() => {
  cleanup()
  dispose()
  vi.restoreAllMocks()
})

function api(notes: MemoryNote[] = [original]): MemoryApi {
  return {
    list: vi.fn(async () => ({ directory: '/temporary/shared-memory', notes })),
    save: vi.fn(async input => ({ ...input, id: input.id ?? 'new', updatedAt: '2026-10-22', revision: 'rev2' })),
    delete: vi.fn(async () => {})
  }
}

describe('shared memory editor', () => {
  it('loads, edits and saves with the last observed revision', async () => {
    const store = api()
    render(<MemoryView api={store} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Notes: First' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Markdown' }), { target: { value: 'Updated [[Second]]' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(store.save).toHaveBeenCalledWith({
        id: 'one',
        title: 'First',
        content: 'Updated [[Second]]',
        expectedRevision: 'rev1'
      })
    )
    expect(await screen.findByText('Saved')).toBeTruthy()
    expect((screen.getByRole('textbox', { name: 'Markdown' }) as HTMLTextAreaElement).value).toBe('Updated [[Second]]')
  })
  it('retains an unsaved draft when another writer causes a conflict', async () => {
    const store = api()
    vi.mocked(store.save).mockRejectedValue(new Error('conflict'))
    render(<MemoryView api={store} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Notes: First' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Markdown' }), { target: { value: 'Keep this draft' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toContain('changed elsewhere')
    expect((screen.getByRole('textbox', { name: 'Markdown' }) as HTMLTextAreaElement).value).toBe('Keep this draft')
    expect(JSON.parse(sessionStorage.getItem('spqr-shared-memory:draft')!).content).toBe('Keep this draft')
  })
  it('creates a note from an empty shared library without seeding fake notes', async () => {
    const store = api([])
    render(<MemoryView api={store} />)
    await screen.findByText('Start your shared library')
    expect(store.save).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'New note' })[0])
    fireEvent.change(screen.getByRole('textbox', { name: 'Note title' }), { target: { value: 'Knowledge' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(store.save).toHaveBeenCalledWith({ title: 'Knowledge', content: '' }))
  })
  it('derives backlinks and creates a draft for a missing link', async () => {
    const second = { ...original, id: 'two', title: 'Second', content: '[[Absent]]' }
    render(<MemoryView api={api([original, second])} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Notes: Second' }))
    expect(screen.getAllByRole('button', { name: 'First' }).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Absent' }))
    expect((screen.getByRole('textbox', { name: 'Note title' }) as HTMLInputElement).value).toBe('Absent')
  })
  it('requires explicit confirmation before deleting persisted notes', async () => {
    const store = api()
    render(<MemoryView api={store} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Notes: First' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete note' }))
    expect(store.delete).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete note' })[1])
    await waitFor(() => expect(store.delete).toHaveBeenCalledWith({ id: 'one', expectedRevision: 'rev1' }))
  })
})
