import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { memoryRendererUrlMatches, registerMemoryIpc } from '../src/plugins/spqr/native/memory-ipc'

describe('shared memory native capability', () => {
  it('matches only the shell document, ignoring navigation state', () => {
    expect(
      memoryRendererUrlMatches(
        'file:///app/dist/index.html?win=secondary#/shared-memory',
        'file:///app/dist/index.html'
      )
    ).toBe(true)
    expect(memoryRendererUrlMatches('http://127.0.0.1:5174/#/shared-memory', 'http://127.0.0.1:5174/')).toBe(true)

    for (const candidate of [
      'file:///tmp/index.html',
      'http://127.0.0.1:5174/guest',
      'https://evil.example/',
      'javascript:alert(1)',
      'bad'
    ]) {
      expect(memoryRendererUrlMatches(candidate, 'file:///app/dist/index.html')).toBe(false)
    }
  })
  it('refuses untrusted frames and exposes only note operations', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'spqr-memory-ipc-'))

    try {
      const handlers = new Map<string, (...args: any[]) => unknown>()
      registerMemoryIpc(
        {
          handle: (name, handler) => {
            handlers.set(name, handler)
          }
        },
        root,
        event => Boolean((event as any).trusted)
      )
      expect([...handlers.keys()]).toEqual(['spqr:memory:list', 'spqr:memory:save', 'spqr:memory:delete'])
      expect(() => handlers.get('spqr:memory:list')!({ trusted: false })).toThrow('memory_access_denied')
      expect(await handlers.get('spqr:memory:list')!({ trusted: true })).toEqual({ directory: root, notes: [] })

      const note: any = await handlers.get('spqr:memory:save')!(
        { trusted: true },
        { title: 'Shared', content: '[[Links]]' }
      )

      await expect(
        handlers.get('spqr:memory:save')!({ trusted: true }, { ...note, expectedRevision: '0'.repeat(64) })
      ).rejects.toThrow('conflict')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
