import assert from 'node:assert/strict'
import type * as FsPromises from 'node:fs/promises'
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { onTestFinished, test, vi } from 'vitest'

import { MemoryStore } from '../src/plugins/spqr/native/memory-store'

const faults = vi.hoisted(() => ({ operation: '', directorySyncs: 0 }))
vi.mock('node:fs/promises', async importOriginal => {
  const original = await importOriginal<typeof FsPromises>()

  return {
    ...original,
    open: async (filename: string, flags: number, mode?: number) => {
      const handle = await original.open(filename, flags, mode)

      if (filename.endsWith('.tmp')) {
        for (const method of ['writeFile', 'sync', 'close'] as const) {
          const invoke = handle[method].bind(handle)
          Object.defineProperty(handle, method, {
            value: async (...args: unknown[]) => {
              if (faults.operation === method) {
                if (method === 'close') {await (invoke as () => Promise<void>)()}
                throw new Error('injected_disk_failure')
              }

              return (invoke as (...parameters: unknown[]) => Promise<unknown>)(...args)
            }
          })
        }
      } else if ((await handle.stat()).isDirectory()) {
        const sync = handle.sync.bind(handle)

        handle.sync = async () => {
          faults.directorySyncs++

          return sync()
        }
      }

      return handle
    }
  }
})

async function fixture(t: any) {
  const root = await mkdtemp(path.join(tmpdir(), 'spqr-memory-test-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))

  return { root, store: new MemoryStore(path.join(root, 'notes')) }
}

test('persists Markdown across stores and rejects stale update/delete', async t => {
  const { root, store } = await fixture(t)
  const note = await store.save({ title: 'A note', content: 'Hello [[World]]' })
  assert.equal(await readFile(path.join(root, 'notes', `${note.id}.md`), 'utf8'), '# A note\n\nHello [[World]]')
  const again = new MemoryStore(path.join(root, 'notes'))
  assert.deepEqual((await again.list()).notes, [note])
  const changed = await again.save({ ...note, content: 'Changed', expectedRevision: note.revision })
  await assert.rejects(store.save({ ...note, expectedRevision: note.revision }), /conflict/)
  await assert.rejects(store.delete({ id: note.id, expectedRevision: note.revision }), /conflict/)
  await store.delete({ id: note.id, expectedRevision: changed.revision })
  assert.equal((await store.list()).notes.length, 0)
})

test('concurrent stores cannot overwrite the same revision', async t => {
  const { root, store } = await fixture(t)
  const note = await store.save({ title: 'Shared', content: 'Original' })
  const stores = [store, new MemoryStore(path.join(root, 'notes'))]

  const results = await Promise.allSettled(
    stores.map((s, i) => s.save({ ...note, content: String(i), expectedRevision: note.revision }))
  )

  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(results.filter(r => r.status === 'rejected').length, 1)
})

test('rejects malformed ids, oversized content and missing revision', async t => {
  const { store } = await fixture(t)

  for (const id of ['../escape', '/tmp/escape', 'not-a-uuid']) {
    await assert.rejects(store.save({ id, title: 'Bad', content: '' }), /invalid_id/)
    await assert.rejects(store.delete({ id, expectedRevision: 'a'.repeat(64) }), /invalid_id/)
  }

  await assert.rejects(store.save({ title: 'bad\nheading', content: '' }), /invalid_title/)
  await assert.rejects(store.save({ title: 'Big', content: 'x'.repeat(1_000_001) }), /content_too_large/)
  const note = await store.save({ title: 'Fine', content: '' })
  await assert.rejects(store.save({ id: note.id, title: 'Changed', content: '' }), /revision_required/)
})

test('symlink notes and library directories never expose or alter their targets', async t => {
  const { root, store } = await fixture(t)
  await store.list()
  const outside = path.join(root, 'outside.md')
  await writeFile(outside, '# Secret\n\nDo not read')
  const id = '00000000-0000-4000-8000-000000000000'
  await symlink(outside, path.join(root, 'notes', `${id}.md`))
  await assert.rejects(store.list(), /unsafe_file/)
  await assert.rejects(
    store.save({ id, title: 'Overwrite', content: '', expectedRevision: 'a'.repeat(64) }),
    /unsafe_file/
  )
  await assert.rejects(store.delete({ id, expectedRevision: 'a'.repeat(64) }), /unsafe_file/)
  assert.equal(await readFile(outside, 'utf8'), '# Secret\n\nDo not read')
  await symlink(path.join(root, 'notes'), path.join(root, 'alias'))
  await assert.rejects(new MemoryStore(path.join(root, 'alias')).list(), /unsafe_directory/)
})

test('snapshots queued save input before caller mutation', async t => {
  const { store } = await fixture(t)
  const note = await store.save({ title: 'Original', content: 'Original' })
  const input = { id: note.id, title: 'Safe', content: 'Intended', expectedRevision: note.revision }
  const pending = store.save(input)
  input.title = 'Changed after call'
  input.content = 'x'.repeat(1_000_001)
  input.id = '../escape'
  const saved = await pending
  assert.equal(saved.id, note.id)
  assert.equal(saved.title, 'Safe')
  assert.equal(saved.content, 'Intended')
})

test('snapshots delete authority before caller mutation', async t => {
  const { store } = await fixture(t)
  const first = await store.save({ title: 'First', content: 'one' })
  const second = await store.save({ title: 'Second', content: 'two' })
  const input = { id: first.id, expectedRevision: first.revision }
  const pending = store.delete(input)
  input.id = second.id
  input.expectedRevision = second.revision
  await pending
  assert.deepEqual(
    (await store.list()).notes.map(n => n.id),
    [second.id]
  )
})

for (const operation of ['writeFile', 'sync', 'close']) {
  test(`cleans temporary files after ${operation} failure`, async t => {
    const { root, store } = await fixture(t)
    faults.operation = operation

    try {
      await assert.rejects(store.save({ title: 'Fail safely', content: 'body' }), /injected_disk_failure/)
    } finally {
      faults.operation = ''
    }

    assert.deepEqual(await readdir(path.join(root, 'notes')), [])
    const saved = await store.save({ title: 'Recovered', content: '' })
    assert.equal(saved.title, 'Recovered')
  })
}

test('delete syncs its directory before reporting success', async t => {
  const { store } = await fixture(t)
  const note = await store.save({ title: 'Delete', content: '' })
  const before = faults.directorySyncs
  await store.delete({ id: note.id, expectedRevision: note.revision })
  assert.equal(faults.directorySyncs, before + 1)
})

test('agent CLI shares persistence and requires explicit directory and revisions', async t => {
  const { root, store } = await fixture(t)
  const { spawn } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const cli = fileURLToPath(new URL('../src/plugins/spqr/native/memory-cli.mjs', import.meta.url))

  async function call(args: string[], data?: object): Promise<{ code: number | null; out: string; err: string }> {
    const child = spawn(process.execPath, [cli, ...args], { stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', chunk => {
      out += chunk
    })
    child.stderr.on('data', chunk => {
      err += chunk
    })
    const timeout = setTimeout(() => child.kill('SIGKILL'), 10_000)

    const done = new Promise<{ code: number | null; out: string; err: string }>((resolve, reject) => {
      child.on('error', reject)
      child.on('close', code => {
        clearTimeout(timeout)
        resolve({ code, out, err })
      })
    })

    child.stdin.end(data ? JSON.stringify(data) : '')

    return done
  }

  assert.equal((await call(['list'])).code, 1)
  const prefix = ['--directory', path.join(root, 'notes')]
  const created = await call([...prefix, 'save'], { title: 'From agent', content: 'Shared [[Knowledge]]' })
  assert.equal(created.code, 0, JSON.stringify(created))
  const note = JSON.parse(created.out)
  assert.equal((await store.list()).notes[0].id, note.id)
  assert.equal(JSON.parse((await call([...prefix, 'read', note.id])).out).content, 'Shared [[Knowledge]]')
  assert.equal(JSON.parse((await call([...prefix, 'search', 'knowledge'])).out).notes.length, 1)
  assert.equal((await call([...prefix, 'delete'], { id: note.id })).code, 1)
  assert.equal((await call([...prefix, 'delete'], { id: note.id, expectedRevision: note.revision })).code, 0)
  assert.equal((await store.list()).notes.length, 0)
})
