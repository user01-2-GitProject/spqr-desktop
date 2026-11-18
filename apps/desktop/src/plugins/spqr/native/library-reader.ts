/**
 * The Library of Alexandria folder, read-only. The Graph window and the Library
 * window's map draw these notes. Nothing here writes, renames or deletes a file.
 *
 * Safety: symlinks are never followed (no escape out of the folder), dot files
 * and dot folders are skipped (.obsidian, .git, .trash), and caps bound the walk.
 */
import { createHash } from 'node:crypto'
import { lstat, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

export interface LibraryNote {
  /** Path relative to the Library folder, with forward slashes. */
  id: string
  title: string
  content: string
  updatedAt: string
  revision: string
}

export interface LibraryListing {
  directory: string | null
  notes: LibraryNote[]
  /** True when a cap stopped the walk early. */
  truncated: boolean
}

export const LIBRARY_MAX_FILES = 5000
export const LIBRARY_MAX_FILE_BYTES = 1_000_000

/** Every `.md` file path under `directory` (relative), within the caps. */
async function markdownFiles(directory: string, maxFiles: number): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = []
  const pending = ['']
  let truncated = false

  while (pending.length) {
    const relative = pending.shift() as string
    let entries

    try {
      entries = await readdir(path.join(directory, relative), { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) {
        continue
      }

      const child = relative ? `${relative}/${entry.name}` : entry.name

      if (entry.isDirectory()) {
        pending.push(child)
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        if (files.length >= maxFiles) {
          truncated = true

          return { files, truncated }
        }

        files.push(child)
      }
    }
  }

  return { files, truncated }
}

/** Count notes cheaply (for the setup screen) without reading their content. */
export async function countLibraryNotes(directory: string): Promise<{ count: number; truncated: boolean }> {
  const { files, truncated } = await markdownFiles(directory, LIBRARY_MAX_FILES)

  return { count: files.length, truncated }
}

export async function listLibrary(directory: string | null): Promise<LibraryListing> {
  if (!directory) {
    return { directory: null, notes: [], truncated: false }
  }

  const { files, truncated } = await markdownFiles(directory, LIBRARY_MAX_FILES)
  const notes: LibraryNote[] = []

  for (const relative of files) {
    const absolute = path.join(directory, relative)

    try {
      const info = await lstat(absolute)

      if (!info.isFile() || info.size > LIBRARY_MAX_FILE_BYTES) {
        continue
      }

      const bytes = await readFile(absolute)

      notes.push({
        id: relative,
        title: path.basename(relative, path.extname(relative)),
        content: bytes.toString('utf8'),
        updatedAt: info.mtime.toISOString(),
        revision: createHash('sha256').update(bytes).digest('hex')
      })
    } catch {
      // A note that vanished or cannot be read is skipped, not fatal.
    }
  }

  return { directory, notes, truncated }
}
