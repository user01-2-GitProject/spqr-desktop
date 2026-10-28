import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rename, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'

export interface MemoryNote {
  id: string
  title: string
  content: string
  updatedAt: string
  revision: string
}
export interface MemoryLibrary {
  directory: string
  notes: MemoryNote[]
}
interface SaveNote {
  id?: string
  title: string
  content: string
  expectedRevision?: string
}
interface DeleteNote {
  id: string
  expectedRevision: string
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const REVISION = /^[0-9a-f]{64}$/
const MAX_CONTENT = 1_000_000
const MAX_FILE = MAX_CONTENT + 2048
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const code = (e: unknown) => (e as NodeJS.ErrnoException)?.code

function checkId(id: string) {
  if (typeof id !== 'string' || !UUID.test(id)) {throw new Error('invalid_id')}
}

function checkRevision(value: unknown) {
  if (typeof value !== 'string' || !REVISION.test(value)) {throw new Error('revision_required')}
}

/** One shared Markdown library. Lock directories coordinate app and CLI processes.
 * A crash may leave .mutation.lock behind: fail closed; operator may remove it only
 * after confirming all library writers stopped. No automatic stale-lock eviction.
 * Same-UID adversaries able to replace ancestor directories are outside this boundary.
 */
export class MemoryStore {
  readonly directory: string
  private queue: Promise<unknown> = Promise.resolve()
  constructor(directory: string) {
    if (!path.isAbsolute(directory)) {throw new Error('invalid_directory')}
    this.directory = path.resolve(directory)
  }
  private async prepare() {
    // Reject existing symlink components before creating missing directories.
    let current = path.parse(this.directory).root

    for (const component of this.directory.slice(current.length).split(path.sep)) {
      current = path.join(current, component)

      try {
        const info = await lstat(current)

        if (!info.isDirectory() || info.isSymbolicLink()) {throw new Error('unsafe_directory')}
      } catch (e) {
        if (code(e) !== 'ENOENT') {throw e}
        await mkdir(current, { mode: 0o700 }).catch(async err => {
          if (code(err) !== 'EEXIST') {throw err}
          const info = await lstat(current)

          if (!info.isDirectory() || info.isSymbolicLink()) {throw new Error('unsafe_directory')}
        })
      }
    }

    if ((await realpath(this.directory)) !== this.directory) {throw new Error('unsafe_directory')}
  }
  private transact<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.queue.then(async () => {
      await this.prepare()
      const lock = path.join(this.directory, '.mutation.lock')
      let held = false

      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          await mkdir(lock, { mode: 0o700 })
          held = true

          break
        } catch (e) {
          if (code(e) !== 'EEXIST') {throw e}
        }

        await new Promise(resolve => setTimeout(resolve, 20))
      }

      if (!held) {throw new Error('library_busy')}

      try {
        return await operation()
      } finally {
        await rmdir(lock)
      }
    })

    this.queue = pending.catch(() => undefined)

    return pending
  }
  private async read(id: string): Promise<MemoryNote> {
    checkId(id)
    const filename = path.join(this.directory, `${id}.md`)
    const info = await lstat(filename)

    if (!info.isFile() || info.isSymbolicLink()) {throw new Error('unsafe_file')}
    let file

    try {
      file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    } catch (e) {
      if (code(e) === 'ELOOP') {throw new Error('unsafe_file')}
      throw e
    }

    try {
      const stat = await file.stat()

      if (!stat.isFile() || stat.size > MAX_FILE) {throw new Error('unsafe_file')}
      const bytes = Buffer.alloc(MAX_FILE + 1)
      let used = 0

      while (used < bytes.length) {
        const read = await file.read(bytes, used, bytes.length - used, null)

        if (!read.bytesRead) {break}
        used += read.bytesRead
      }

      if (used > MAX_FILE) {throw new Error('unsafe_file')}
      const data = bytes.subarray(0, used)
      const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
      const match = /^# ([^\r\n]{1,200})\n\n([\s\S]*)$/.exec(text)

      if (!match || Buffer.byteLength(match[2]) > MAX_CONTENT) {throw new Error('invalid_note')}

      return { id, title: match[1], content: match[2], updatedAt: stat.mtime.toISOString(), revision: hash(data) }
    } finally {
      await file.close()
    }
  }
  async list(): Promise<MemoryLibrary> {
    return this.transact(async () => {
      const files = await readdir(this.directory)
      const notes: MemoryNote[] = []

      for (const filename of files.sort()) {
        if (!filename.endsWith('.md')) {continue}
        const id = filename.slice(0, -3)

        if (!UUID.test(id)) {continue}
        notes.push(await this.read(id))
      }

      return {
        directory: this.directory,
        notes: notes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
      }
    })
  }
  async save(value: SaveNote): Promise<MemoryNote> {
    if (!value || typeof value !== 'object') {throw new Error('invalid_note')}
    const input = { id: value.id, title: value.title, content: value.content, expectedRevision: value.expectedRevision }

    if (!input || typeof input !== 'object') {throw new Error('invalid_note')}

    if (input.id !== undefined) {checkId(input.id)}

    if (
      typeof input.title !== 'string' ||
      !input.title.trim() ||
      input.title.length > 200 ||
      Array.from(input.title).some(character => character.charCodeAt(0) < 32)
    )
      {throw new Error('invalid_title')}

    if (typeof input.content !== 'string' || Buffer.byteLength(input.content) > MAX_CONTENT)
      {throw new Error('content_too_large')}

    if (input.content.includes('\0')) {throw new Error('invalid_content')}

    if (input.id !== undefined) {checkRevision(input.expectedRevision)}
    else if (input.expectedRevision !== undefined) {throw new Error('invalid_revision')}

    return this.transact(async () => {
      const id = input.id ?? randomUUID()

      if (input.id) {
        let old

        try {
          old = await this.read(id)
        } catch (e) {
          if (code(e) === 'ENOENT') {throw new Error('conflict')}
          throw e
        }

        if (old.revision !== input.expectedRevision) {throw new Error('conflict')}
      }

      const filename = path.join(this.directory, `${id}.md`)
      const temporary = path.join(this.directory, `.${randomUUID()}.tmp`)

      try {
        const file = await open(
          temporary,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
          0o600
        )

        try {
          await file.writeFile(`# ${input.title.trim()}\n\n${input.content}`, 'utf8')
          await file.sync()
        } finally {
          await file.close()
        }

        await rename(temporary, filename)
        await this.syncDirectory()
      } finally {
        await unlink(temporary).catch(e => {
          if (code(e) !== 'ENOENT') {throw e}
        })
      }

      return this.read(id)
    })
  }
  private async syncDirectory(): Promise<void> {
    const directory = await open(this.directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)

    try {
      await directory.sync()
    } finally {
      await directory.close()
    }
  }
  async delete(value: DeleteNote): Promise<void> {
    if (!value || typeof value !== 'object') {throw new Error('invalid_note')}
    const input = { id: value.id, expectedRevision: value.expectedRevision }

    if (!input || typeof input !== 'object') {throw new Error('invalid_note')}
    checkId(input.id)
    checkRevision(input.expectedRevision)

    return this.transact(async () => {
      let note

      try {
        note = await this.read(input.id)
      } catch (e) {
        if (code(e) === 'ENOENT') {throw new Error('conflict')}
        throw e
      }

      if (note.revision !== input.expectedRevision) {throw new Error('conflict')}
      await unlink(path.join(this.directory, `${input.id}.md`))
      await this.syncDirectory()
    })
  }
}
