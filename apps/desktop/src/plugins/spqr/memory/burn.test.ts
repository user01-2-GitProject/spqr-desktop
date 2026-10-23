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
