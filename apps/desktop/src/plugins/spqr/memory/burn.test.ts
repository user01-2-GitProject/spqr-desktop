import { describe, expect, it, vi } from 'vitest'

import { ashesPath, burnLibrary } from './burn'
import type { MemoryApi, MemoryLibrary } from './types'

const library = {
  directory: '/home/u/.spqr/memory',
  notes: [
    { id: 'a', title: 'A', content: 'x', revision: 'r1' },
    { id: 'b', title: 'B', content: 'y', revision: 'r2' }
  ]
} as unknown as MemoryLibrary

const api = () => ({ list: vi.fn(), save: vi.fn(), delete: vi.fn(async () => undefined) }) as unknown as MemoryApi

describe('burnLibrary', () => {
  it('writes the ashes beside the library, then removes every note', async () => {
    const a = api()
    const writeText = vi.fn(async (path: string) => ({ path }))
    const { backupPath } = await burnLibrary(a, library, { backup: true, writeText })
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(backupPath).toMatch(/^\/home\/u\/\.spqr\/library-of-alexandria-ashes-.*\.json$/)
    expect(a.delete).toHaveBeenCalledWith({ id: 'a', expectedRevision: 'r1' })
    expect(a.delete).toHaveBeenCalledWith({ id: 'b', expectedRevision: 'r2' })
  })

  it('refuses to burn when a backup is wanted but cannot be written', async () => {
    const a = api()
    await expect(burnLibrary(a, library, { backup: true })).rejects.toThrow('backup_unavailable')
    expect(a.delete).not.toHaveBeenCalled()
  })

  it('burns without a copy when backups are off', async () => {
    const a = api()
    expect(await burnLibrary(a, library, { backup: false })).toEqual({ backupPath: undefined })
    expect(a.delete).toHaveBeenCalledTimes(2)
  })

  it('names the ashes by time', () => {
    expect(ashesPath('/x/mem/', new Date('2026-10-23T02:00:00Z'))).toBe(
      '/x/library-of-alexandria-ashes-2026-10-23T02-00-00-000Z.json'
    )
  })
})

describe('backupBeforeBurn', () => {
  it('defaults to backing up and remembers the choice', async () => {
    const { backupBeforeBurn, setBackupBeforeBurn } = await import('./burn')

    localStorage.clear()
    expect(backupBeforeBurn()).toBe(true)
    setBackupBeforeBurn(false)
    expect(backupBeforeBurn()).toBe(false)
    setBackupBeforeBurn(true)
    expect(backupBeforeBurn()).toBe(true)
  })

  it('falls back to backing up when storage is unavailable', async () => {
    const { backupBeforeBurn, setBackupBeforeBurn } = await import('./burn')

    const blocked = () => {
      throw new Error('blocked')
    }

    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked })

    try {
      expect(() => setBackupBeforeBurn(false)).not.toThrow()
      expect(backupBeforeBurn()).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('burnLibrary edge cases', () => {
  it('an empty library still leaves a backup and deletes nothing', async () => {
    const a = api()
    const writeText = vi.fn(async (path: string, _content: string) => ({ path }))
    const empty = { ...library, notes: [] } as unknown as MemoryLibrary

    const { backupPath } = await burnLibrary(a, empty, { backup: true, writeText })

    expect(backupPath).toBeTruthy()
    expect(JSON.parse(writeText.mock.calls[0][1]).notes).toEqual([])
    expect(a.delete).not.toHaveBeenCalled()
  })

  it('a failed backup write stops the fire before any note is deleted', async () => {
    const a = api()

    const writeText = vi.fn(async () => {
      throw new Error('disk full')
    })

    await expect(burnLibrary(a, library, { backup: true, writeText })).rejects.toThrow('disk full')
    expect(a.delete).not.toHaveBeenCalled()
  })

  it('puts the ashes beside the folder whatever the slashes', () => {
    const when = new Date('2026-10-23T02:00:00Z')

    expect(ashesPath('C:\\Users\\u\\memory', when)).toBe('C:\\Users\\u/library-of-alexandria-ashes-2026-10-23T02-00-00-000Z.json')
  })
})
