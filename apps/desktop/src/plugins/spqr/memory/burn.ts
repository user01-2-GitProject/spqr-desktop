/**
 * Caesar's decree: burn the Library of Alexandria and start fresh.
 *
 * Settings ▸ Plugins ▸ Library of Alexandria decides what burning does:
 * back up first (default) writes the whole library as one JSON file beside
 * the library folder before the notes are deleted; turning it off deletes
 * the memory for good.
 */

import type { MemoryApi, MemoryLibrary } from './types'

const BACKUP_KEY = 'spqr-library:backup-before-burn'

export function backupBeforeBurn(): boolean {
  try {
    return localStorage.getItem(BACKUP_KEY) !== 'false'
  } catch {
    return true
  }
}

export function setBackupBeforeBurn(on: boolean) {
  try {
    localStorage.setItem(BACKUP_KEY, String(on))
  } catch {
    /* Without storage the safe default (back up) applies. */
  }
}

type WriteText = (path: string, content: string) => Promise<{ path: string }>

/** Where the ashes go: a timestamped JSON file in the library folder's parent. */
export function ashesPath(directory: string, now = new Date()): string {
  const parent = directory.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '')
  const stamp = now.toISOString().replace(/[:.]/g, '-')

  return `${parent}/library-of-alexandria-ashes-${stamp}.json`
}

/** Burn every note. Returns the backup path when one was written. */
export async function burnLibrary(
  api: MemoryApi,
  library: MemoryLibrary,
  { backup, writeText }: { backup: boolean; writeText?: WriteText }
): Promise<{ backupPath?: string }> {
  let backupPath: string | undefined

  if (backup) {
    // No backup, no fire: if the copy can't be written the library stays standing.
    if (!writeText) {throw new Error('backup_unavailable')}
    backupPath = (await writeText(ashesPath(library.directory), JSON.stringify(library, null, 2))).path
  }

  for (const note of library.notes) {
    await api.delete({ id: note.id, expectedRevision: note.revision })
  }

  return { backupPath }
}
