/** Deliberate local capability. Never accepts paths or profile authority from a renderer. */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'

import { MemoryStore } from './memory-store'

export function registerMemoryIpc(
  ipc: Pick<IpcMain, 'handle'>,
  directory: string,
  trusted: (event: IpcMainInvokeEvent) => boolean
) {
  const store = new MemoryStore(directory)

  const handle = (channel: string, operation: (input: unknown) => unknown) => {
    ipc.handle(channel, (event, input) => {
      if (!trusted(event)) {throw new Error('memory_access_denied')}

      return operation(input)
    })
  }

  handle('spqr:memory:list', () => store.list())
  handle('spqr:memory:save', input => store.save(input as Parameters<MemoryStore['save']>[0]))
  handle('spqr:memory:delete', input => store.delete(input as Parameters<MemoryStore['delete']>[0]))
}

/** Hash navigation and app query options do not change the trusted shell document. */
export function memoryRendererUrlMatches(candidate: string, shell: string): boolean {
  try {
    const actual = new URL(candidate)
    const expected = new URL(shell)

    if (!['file:', 'http:', 'https:'].includes(expected.protocol)) {return false}
    actual.hash = ''
    actual.search = ''
    expected.hash = ''
    expected.search = ''

    return actual.href === expected.href
  } catch {
    return false
  }
}
