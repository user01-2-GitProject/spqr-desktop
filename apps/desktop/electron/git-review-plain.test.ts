import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, test, vi } from 'vitest'

import { forgetHistories, LIMITS, prepareUndo, setHistoryHome, startEditing } from '../spqr-engine/history.mjs'

import {
  fileDiffVsHead,
  repoStatus,
  reviewCommit,
  reviewDiff,
  reviewList,
  reviewRevert,
  reviewStage,
  reviewUntracked
} from './git-review-ops'

let root: string
let folder: string
let engine: string
const limits = { ...LIMITS }

const at = (name: string) => path.join(folder, name)
const read = (name: string) => fs.readFileSync(at(name), 'utf8')
const store = () => path.join(engine, 'history')
const stores = () => (fs.existsSync(store()) ? fs.readdirSync(store()) : [])

const write = (name: string, text: Buffer | string = 'x\n', mode = 0o644) => {
  fs.mkdirSync(path.dirname(at(name)), { recursive: true })
  fs.writeFileSync(at(name), text)
  fs.chmodSync(at(name), mode)
}

const list = () => reviewList(folder, 'uncommitted', null, 'git')
const rows = async () => (await list()).files.map(file => `${file.status} ${file.path}`)

const keep = async () => reviewCommit(folder, '', false, 'git', (await list()).plain?.seen ?? undefined)

const undo = async (file: null | string, confirmed: string[] = []) => {
  const { files, plain } = await list()
  const seen = file === null ? plain?.seen : files.find(row => row.path === file)?.seen

  return reviewRevert(folder, file, 'git', confirmed, seen ?? undefined)
}

const undoAll = async () => undo(null, (await reviewUntracked(folder, null, 'git')).files as string[])

function listing(dir = folder, below = ''): string[] {
  return fs.readdirSync(path.join(dir, below)).flatMap(name => {
    const rel = path.join(below, name)
    const stat = fs.lstatSync(path.join(dir, rel))
    const mode = (stat.mode & 0o7777).toString(8)

    if (stat.isSymbolicLink()) {
      return [`${rel} -> ${fs.readlinkSync(path.join(dir, rel))}`]
    }

    return stat.isDirectory()
      ? [`${rel}/ ${mode}`, ...listing(dir, rel)]
      : [`${rel} ${mode} ${fs.readFileSync(path.join(dir, rel)).toString('hex')}`]
  })
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-plain-')))
  folder = path.join(root, 'project')
  engine = path.join(root, 'engine')
  fs.mkdirSync(folder)
  fs.mkdirSync(engine)
  setHistoryHome(engine)
  vi.stubEnv('HOME', root)
})

afterEach(() => {
  vi.unstubAllEnvs()
  Object.assign(LIMITS, limits)
  fs.rmSync(root, { recursive: true, force: true })
})

test('a plain folder shows what changed, undoes it, keeps it, and is never written to', async () => {
  write('notes.txt', 'one\n')
  write('private.txt', 'secret\n', 0o600)
  write('run.sh', '#!/bin/sh\n', 0o755)
  write('photo.bin', Buffer.from([0, 1, 2, 255]))
  write('closed/deep.txt', 'deep\n')
  fs.chmodSync(at('closed'), 0o700)
  fs.symlinkSync('/etc/passwd', at('link'))
  fs.mkdirSync(at('empty'))
  const before = listing()

  await prepareUndo(folder)
  assert.deepEqual(await rows(), [])
  assert.deepEqual(listing(), before)

  write('notes.txt', 'one\ntwo\n')
  fs.rmSync(at('private.txt'))
  fs.chmodSync(at('run.sh'), 0o644)
  write('photo.bin', Buffer.from([0, 9]))
  fs.rmSync(at('closed'), { recursive: true })
  fs.rmSync(at('link'))
  fs.symlinkSync('/etc/hostname', at('link'))
  write('made/new.txt', 'new\n')

  assert.deepEqual(await rows(), [
    'D closed/deep.txt',
    'M link',
    '? made/new.txt',
    'M notes.txt',
    'M photo.bin',
    'D private.txt',
    'M run.sh'
  ])
  assert.match(await reviewDiff(folder, 'notes.txt', 'branch', null, false, 'git'), /\+two/)
  assert.match(await reviewDiff(folder, 'made/new.txt', 'uncommitted', null, false, 'git'), /\+new/)
  assert.match(await fileDiffVsHead(folder, 'notes.txt', 'git'), /\+two/)
  assert.match(await fileDiffVsHead(folder, 'made/new.txt', 'git'), /\+new/)

  const status: any = await repoStatus(folder, 'git')

  assert.deepEqual([status?.plain, status?.branch, status?.changed, status?.untracked], [true, null, 7, 1])

  await undoAll()
  assert.deepEqual(await rows(), [])
  assert.deepEqual(
    listing().filter(line => !line.startsWith('made/')),
    before
  )

  write('notes.txt', 'kept\n')
  await keep()
  assert.deepEqual(await rows(), [])
  write('notes.txt', 'later\n')
  await undo('notes.txt')
  assert.equal(read('notes.txt'), 'kept\n')
  assert.ok(!fs.existsSync(at('.git')))
})

test('undo names every new file it deletes, and never destroys one it did not name', async () => {
  write('file.txt', 'mine\n')
  write('dir/inner.txt', 'inner\n')
  await prepareUndo(folder)

  write('new.txt')
  write('surprise.txt')
  await undo(null, ['new.txt', 'file.txt', '../engine'])
  assert.ok(!fs.existsSync(at('new.txt')) && fs.existsSync(at('surprise.txt')) && fs.existsSync(at('file.txt')))
  fs.rmSync(at('surprise.txt'))

  fs.rmSync(at('file.txt'))
  write('file.txt/unnamed.txt', 'work\n')
  fs.rmSync(at('dir'), { recursive: true })
  write('dir', 'work\n')
  await assert.rejects(undo(null), /dir\/inner\.txt, file\.txt/)
  assert.equal(read('file.txt/unnamed.txt'), 'work\n')
  assert.equal(read('dir'), 'work\n')

  await undoAll()
  assert.equal(read('file.txt'), 'mine\n')
  assert.equal(read('dir/inner.txt'), 'inner\n')
})

test('undo does not write through a link that took the place of a folder', async () => {
  const outside = path.join(root, 'outside')

  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside, 'a.txt'), 'not yours\n')
  write('sub/a.txt', 'inside\n')
  await prepareUndo(folder)
  fs.rmSync(at('sub'), { recursive: true })
  fs.symlinkSync(outside, at('sub'))

  await assert.rejects(undo('sub/a.txt'), /sub\/a\.txt/)
  await undoAll()
  assert.equal(fs.readFileSync(path.join(outside, 'a.txt'), 'utf8'), 'not yours\n')
  assert.equal(read('sub/a.txt'), 'inside\n')
})

test('names git treats specially, and files an ignore rule hides, are shown and undone', async () => {
  const names = ['*.txt', ':(top)x', '-dash', 'line\nbreak "q" \\', 'ünï.txt', 'git~1', 'hidden.log', 'build/out.txt']

  write('.gitignore', '*.log\nbuild/\n')
  write('plain.txt', 'plain\n')
  names.forEach(name => write(name, 'before\n'))
  await prepareUndo(folder)
  names.forEach(name => write(name, 'after\n'))
  write('made.log')
  assert.deepEqual((await list()).files.map(file => file.path).sort(), [...names, 'made.log'].sort())

  for (const name of names) {
    assert.match(await reviewDiff(folder, name, 'uncommitted', null, false, 'git'), /\+after/)
  }

  write('plain.txt', 'mine\n')
  await undo('*.txt')
  assert.equal(read('plain.txt'), 'mine\n')
  await undoAll()
  names.forEach(name => assert.equal(read(name), 'before\n'))
  assert.ok(!fs.existsSync(at('made.log')))
})

test('nothing in the folder or in the user git settings runs or changes the bytes', async () => {
  const fired = path.join(root, 'fired')
  const trap = path.join(root, 'trap')
  const text = 'a\r\nb\n$Id$\n'

  fs.writeFileSync(trap, `#!/bin/sh\ntouch ${fired}\ncat\n`, { mode: 0o755 })
  fs.writeFileSync(
    path.join(root, '.gitconfig'),
    `[filter "x"]\nclean=${trap}\nsmudge=${trap}\nrequired=true\n[diff "x"]\ntextconv=${trap}\ncommand=${trap}\n[diff]\nexternal=${trap}\n[core]\nfsmonitor=${trap}\nautocrlf=true\nsymlinks=false\nhooksPath=${root}\n`
  )
  fs.copyFileSync(trap, path.join(root, 'post-index-change'))
  write('.gitattributes', '* text=auto eol=crlf ident filter=x diff=x\n*.u working-tree-encoding=UTF-16\n')
  write('.gitmodules', `[submodule "x"]\npath=x\nurl=x\nupdate=!${trap}\n`)
  write('a.txt', text)
  write('a.u', text)
  fs.symlinkSync('a.txt', at('link'))
  await prepareUndo(folder)
  write('a.txt', 'changed\n')
  fs.rmSync(at('a.u'))
  fs.rmSync(at('link'))
  assert.deepEqual(await rows(), ['M a.txt', 'D a.u', 'D link'])
  assert.match(await reviewDiff(folder, 'a.txt', 'uncommitted', null, false, 'git'), /\+changed/)
  await undoAll()
  assert.equal(read('a.txt'), text)
  assert.equal(read('a.u'), text)
  assert.equal(fs.readlinkSync(at('link')), 'a.txt')
  await keep()
  assert.ok(!fs.existsSync(fired))
})

test('a folder SPQR can not copy is refused in plain words, and Review says so', async () => {
  write('a.txt')
  write('b.txt')

  const cases: [Partial<typeof LIMITS>, RegExp][] = [
    [{ files: 1 }, /more than 1 files/],
    [{ bytes: 2 }, /larger than/],
    [{ ms: 0 }, /longer than/],
    [{ free: Infinity }, /not enough free space/]
  ]

  for (const [limit, reason] of cases) {
    Object.assign(LIMITS, limits, limit)
    await assert.rejects(prepareUndo(folder), reason)
    assert.match((await list()).plain?.problem ?? '', reason)
    assert.deepEqual(stores(), [])
  }

  Object.assign(LIMITS, limits)
  vi.stubEnv('PATH', path.join(root, 'nothing'))
  await assert.rejects(prepareUndo(folder), /git.* is not installed/)
  vi.stubEnv('PATH', '/usr/bin:/bin')

  fs.rmSync(store(), { recursive: true, force: true })
  fs.chmodSync(engine, 0o500)
  await assert.rejects(prepareUndo(folder), /could not save a copy/)
  fs.chmodSync(engine, 0o700)

  await prepareUndo(folder)
  assert.equal((await list()).plain?.problem, null)
  assert.equal((await list()).plain?.ready, true)

  fs.renameSync(folder, `${folder}-moved`)
  assert.match((await list()).plain?.problem ?? '', /missing/)
  await assert.rejects(prepareUndo(folder), /missing/)
  fs.renameSync(`${folder}-moved`, folder)
  assert.equal((await list()).plain?.ready, true)
})

test('what is left out of the copy is named in Review', async () => {
  write('a.txt')
  write('sub/node_modules/pkg/index.js')
  write('locked.txt')
  fs.chmodSync(at('locked.txt'), 0)
  await prepareUndo(folder)
  write('sub/node_modules/pkg/index.js', 'changed\n')
  execFileSync('git', ['init', '-q', at('cloned')])
  write('cloned/own.txt')

  const { files, plain } = await list()

  assert.deepEqual(files, [])
  assert.deepEqual(plain?.leftOut, ['cloned/', 'locked.txt', 'sub/node_modules/'])
  await keep()
  await undoAll()
  assert.deepEqual((await list()).plain?.leftOut, plain?.leftOut)
  assert.ok(fs.existsSync(at('cloned/own.txt')))
})

test('a folder in, with or around a real git repository keeps its own ways', async () => {
  write('outer/a.txt')
  execFileSync('git', ['init', '-q', at('outer')])
  await assert.rejects(prepareUndo(folder), /git project inside this folder \(outer\)/)
  assert.deepEqual(stores(), [])

  folder = at('outer')
  const before = listing(at('.git'))

  await prepareUndo(folder)
  assert.deepEqual(stores(), [])
  assert.equal((await list()).plain, undefined)
  write('deep/b.txt')
  assert.equal((await reviewList(at('deep'), 'uncommitted', null, 'git')).plain, undefined)
  assert.deepEqual(listing(at('.git')), before)

  fs.writeFileSync(at('.git/HEAD'), 'garbage\n')
  await assert.rejects(prepareUndo(folder), /git can not read/)
  assert.deepEqual(stores(), [])
})

test('a folder that becomes a git repository uses that, and the private copy goes', async () => {
  write('a.txt')
  await prepareUndo(folder)
  assert.equal(stores().length, 1)
  execFileSync('git', ['init', '-q', folder])
  assert.equal((await list()).plain, undefined)
  await prepareUndo(folder)
  assert.deepEqual(stores(), [])
})

test('the copy is private, does not grow, survives a crash and goes with its project', async () => {
  write('a.txt', 'one\n')
  await Promise.all([prepareUndo(folder), prepareUndo(folder)])
  const [name] = stores()

  assert.equal(stores().length, 1)
  assert.equal(fs.statSync(store()).mode & 0o777, 0o700)
  assert.equal(fs.statSync(path.join(store(), name)).mode & 0o777, 0o700)

  const blobs = () => listing(path.join(store(), name, 'objects')).filter(line => /^..\/.{38} /.test(line)).length

  for (const text of ['two\n', 'three\n', 'four\n']) {
    write('a.txt', text)
    await keep()
  }

  assert.equal(blobs(), 1)
  await Promise.all([1, 2, 3, 4].map(() => keep()))
  assert.deepEqual(stores(), [name])

  fs.mkdirSync(path.join(store(), `${name}.tmp-abc`))
  fs.renameSync(path.join(store(), name), path.join(store(), `${name}.old`))
  setHistoryHome(engine)
  assert.deepEqual(stores(), [name])
  write('a.txt', 'five\n')
  await undoAll()
  assert.equal(read('a.txt'), 'four\n')

  await forgetHistories(kept => kept === folder)
  assert.deepEqual(stores(), [name])
  await forgetHistories(() => false)
  assert.deepEqual(stores(), [])
  assert.equal(read('a.txt'), 'four\n')
})

test('a folder without a copy says so instead of "No diffs", and staging is refused', async () => {
  write('a.txt')
  assert.deepEqual(await list(), {
    base: null,
    files: [],
    plain: { keptAt: null, leftOut: [], more: 0, problem: null, ready: false, seen: null }
  })
  assert.equal(await repoStatus(folder, 'git'), null)
  await assert.rejects(undo(null), /no saved copy/)
  await assert.rejects(reviewStage(folder, null, 'git'), /Keep/)
})

test('Keep accepts exactly the list that was seen, and nothing while an agent works there', async () => {
  write('a.txt', 'one\n')
  write('sub/b.txt', 'one\n')
  await prepareUndo(folder)
  write('a.txt', 'two\n')

  const seen = async () => (await list()).plain?.seen ?? undefined
  const keepSeen = (token?: string) => reviewCommit(folder, '', false, 'git', token)
  const later = [() => write('a.txt', 'six\n'), () => write('new.txt'), () => fs.rmSync(at('sub/b.txt'))]

  for (const change of later) {
    const token = await seen()

    change()
    assert.deepEqual(await keepSeen(token), { ok: false, refused: 'changed' })
  }

  assert.deepEqual(await keepSeen(), { ok: false, refused: 'changed' })
  assert.deepEqual(await rows(), ['M a.txt', '? new.txt', 'D sub/b.txt'])

  for (const place of [folder, at('sub'), root]) {
    const stop = startEditing(place)

    assert.deepEqual(await keepSeen(await seen()), { ok: false, refused: 'working' })
    stop()
  }

  const token = await seen()
  const kept = keepSeen(token)

  while (!stores().some(name => name.includes('.tmp-'))) {
    await new Promise(resolve => setImmediate(resolve))
  }

  write('a.txt', 'meanwhile\n')
  assert.deepEqual(await kept, { ok: false, refused: 'changed' })
  assert.equal(stores().length, 1)

  assert.deepEqual(await keepSeen(await seen()), { ok: true })
  assert.deepEqual(await rows(), [])
})

test('Undo takes back exactly what was seen, and nothing while an agent works there', async () => {
  write('a.txt', 'one\n')
  write('b.txt', 'one\n')
  write('sub/c.txt', 'one\n')
  await prepareUndo(folder)
  write('a.txt', 'two\n')
  write('b.txt', 'two\n')
  write('new.txt', 'made\n')

  const { files, plain } = await list()
  const mark = (name: string) => files.find(row => row.path === name)?.seen
  const changed = { ok: false, refused: 'changed' }

  write('a.txt', 'six\n')
  write('new.txt', 'mine\n')
  assert.deepEqual(await reviewRevert(folder, null, 'git', ['new.txt'], plain?.seen ?? undefined), changed)
  assert.deepEqual(await reviewRevert(folder, 'a.txt', 'git', [], mark('a.txt')), changed)
  assert.deepEqual(await reviewRevert(folder, 'new.txt', 'git', ['new.txt'], mark('new.txt')), changed)
  assert.deepEqual(await reviewRevert(folder, 'a.txt', 'git'), changed)
  assert.deepEqual([read('a.txt'), read('b.txt'), read('new.txt')], ['six\n', 'two\n', 'mine\n'])

  assert.deepEqual(await reviewRevert(folder, 'b.txt', 'git', [], mark('b.txt')), { ok: true })
  assert.equal(read('b.txt'), 'one\n')

  for (const place of [folder, at('sub'), root]) {
    const stop = startEditing(place)

    assert.deepEqual(await undoAll(), { ok: false, refused: 'working' })
    stop()
  }

  assert.equal(read('a.txt'), 'six\n')
  assert.deepEqual(await undoAll(), { ok: true })
  assert.deepEqual(await rows(), [])
})

test('a file written while Undo is at work stays, and the rest is undone', async () => {
  const names = ['a.txt', 'b.txt', 'c.txt', 'dir/d.txt', 'e.txt']

  names.forEach(name => write(name, 'before\n'))
  await prepareUndo(folder)
  names.forEach(name => write(name, 'after\n'))
  fs.utimesSync(at('e.txt'), 1000, 1000)
  fs.rmSync(at('dir'), { recursive: true })
  fs.mkdirSync(at('dir/d.txt/empty'), { recursive: true })
  write('new.txt')
  write('other.txt')

  const { rename } = fs.promises

  const spy = vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
    if (to === at('a.txt')) {
      write('b.txt', 'mine\n')
      write('new.txt', 'mine too\n')

      write('e.txt', 'AFTER\n')
      fs.utimesSync(at('e.txt'), 1000, 1000)
      assert.deepEqual((await list()).files.filter(file => file.path.includes('spqr-undo')), [])
    }

    await rename(from, to)
  })

  const result = await undoAll().finally(() => spy.mockRestore())

  assert.deepEqual(result, { ok: false, refused: 'changed' })
  assert.deepEqual(names.map(read), ['before\n', 'mine\n', 'before\n', 'before\n', 'AFTER\n'])
  assert.deepEqual(await rows(), ['M b.txt', 'M e.txt', '? new.txt'])
  assert.equal(read('new.txt'), 'mine too\n')
})

// Files that were edited, deleted and made, two of them in the way of what comes back.
async function tangle() {
  const kept = ['a.txt', 'b.txt', 'dir/inner.txt', 'file.txt', 'sub/deep/c.txt']

  kept.forEach(name => write(name, `${name} before\n`, 0o640))
  await prepareUndo(folder)

  const before = listing()

  for (const name of ['dir', 'sub', 'file.txt']) {
    fs.rmSync(at(name), { recursive: true })
  }

  const mine = { 'a.txt': 'edited a\n', 'b.txt': 'edited b\n', dir: 'a file now\n', 'file.txt/made.txt': 'made\n', 'new.txt': 'new\n' }

  Object.entries(mine).forEach(([name, text]) => write(name, text))

  return { before, kept, mine }
}

// Every file is the user's or the restored one, new files are all there, and nothing else is.
function assertNothingLost({ kept, mine }: Awaited<ReturnType<typeof tangle>>) {
  const now = new Map(listing().filter(line => !line.includes('/ ')).map(line => [line.split(' ')[0], read(line.split(' ')[0])]))

  for (const [name, text] of Object.entries(mine)) {
    const restored = kept.filter(other => other === name || other.startsWith(`${name}/`) || name.startsWith(`${other}/`))

    assert.ok(now.get(name) === text || restored.some(other => now.get(other) === `${other} before\n`), name)
  }

  for (const [name, text] of now) {
    assert.ok([(mine as Record<string, string>)[name], `${name} before\n`].includes(text), name)
  }
}

test('an undo that stops at any file loses nothing, says what is left, and a second one finishes it', async () => {
  for (const code of ['ENOSPC', 'EACCES']) {
    for (let stop = 1; ; stop++) {
      fs.rmSync(folder, { force: true, recursive: true })
      fs.mkdirSync(folder)
      await forgetHistories(() => false)

      const work = await tangle()
      const { rename } = fs.promises
      let calls = 0

      const spy = vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
        if (++calls === stop) {
          throw Object.assign(new Error(code), { code })
        }

        await rename(from, to)
      })

      const outcome = await undoAll()
        .catch(error => error.message)
        .finally(() => spy.mockRestore())

      if (calls < stop) {
        assert.deepEqual(listing(), work.before)

        break
      }

      assert.match(outcome, code === 'ENOSPC' ? /^Not undone: .*not enough free space/ : /^Not undone: .*may not write/)
      assertNothingLost(work)
      assert.equal(read('new.txt'), 'new\n')
      assert.deepEqual(await undoAll(), { ok: true })
      assert.deepEqual(listing(), work.before)
    }
  }
})

test('an undo cut off by a crash loses nothing, and after the next start a second one finishes it', async () => {
  const engineFile = new URL('../spqr-engine/history.mjs', import.meta.url).href

  const script = `
    import fsp from 'node:fs/promises'
    import { changesIn, historyFor, setHistoryHome, undoChanges } from ${JSON.stringify(engineFile)}
    const [engine, folder, stop] = process.argv.slice(1)
    let calls = 0
    for (const name of ['rename', 'unlink']) {
      const real = fsp[name]
      fsp[name] = async (...args) => {
        if (++calls === Number(stop)) process.kill(process.pid, 'SIGKILL')
        await real(...args)
      }
    }
    setHistoryHome(engine)
    const history = await historyFor(folder)
    const { created, seen } = await changesIn(history)
    await undoChanges(history, null, created, seen)
  `

  const elsewhere = path.join(root, 'elsewhere')
  const kept = () => ['a.txt', 'b.txt', 'dir/inner.txt', 'file.txt', 'sub/deep/c.txt'].map(read)
  let keptMine = false
  let linked = false

  fs.mkdirSync(elsewhere)

  for (let stop = 1, killed = true; killed; stop++) {
    fs.rmSync(folder, { force: true, recursive: true })
    fs.mkdirSync(folder)
    await forgetHistories(() => false)

    const work = await tangle()

    killed = spawnSync(process.execPath, ['--input-type=module', '-e', script, engine, folder, String(stop)]).signal === 'SIGKILL'

    const undoing = fs.readdirSync(folder).find(name => name.startsWith('.spqr-undo-'))

    // The user makes an empty folder where a file was set aside.
    if (undoing && fs.existsSync(at(`${undoing}/aside/dir`)) && !fs.existsSync(at('dir'))) {
      fs.mkdirSync(at('dir/mine'), { recursive: true })
      setHistoryHome(engine)
      assert.ok(fs.existsSync(at('dir/mine')))
      assert.deepEqual(await undoAll(), { ok: true })
      assert.ok(fs.existsSync(at('dir/mine')))
      fs.rmdirSync(at('dir/mine'))
      fs.chmodSync(at('dir'), 0o755)
      assert.deepEqual(kept(), work.kept.map(name => `${name} before\n`))
      keptMine = true

      continue
    }

    // Or a link to a folder elsewhere, where the folder of a set-aside file was.
    if (undoing && fs.existsSync(at(`${undoing}/aside/file.txt/made.txt`)) && !fs.existsSync(at('file.txt/made.txt')) && !linked) {
      fs.rmSync(at('file.txt'), { force: true, recursive: true })
      fs.symlinkSync(elsewhere, at('file.txt'))
      setHistoryHome(engine)
      assert.deepEqual(fs.readdirSync(elsewhere), [])
      assert.equal(read('new.txt'), 'new\n')
      assert.ok(['a.txt', 'b.txt'].every(name => [`${name} before\n`, `edited ${name[0]}\n`].includes(read(name))))
      linked = true

      continue
    }

    setHistoryHome(engine)

    if (killed) {
      assertNothingLost(work)
      assert.equal(read('new.txt'), 'new\n')
      assert.deepEqual(await undoAll(), { ok: true })
    }

    assert.deepEqual(listing(), work.before)
    assert.ok(stop > 5 || killed)
  }

  assert.ok(keptMine && linked)

  fs.writeFileSync(path.join(store(), stores()[0], 'undoing'), '')
  setHistoryHome(engine)
  assert.ok(fs.existsSync(at('a.txt')))
})

test.skipIf(spawnSync('bwrap', ['--dev-bind', '/', '/', 'true']).status !== 0)('on a full disk nothing is undone and nothing is lost', () => {
  const script = `
    import assert from 'node:assert/strict'
    import { randomBytes } from 'node:crypto'
    import fs from 'node:fs'
    import { changesIn, historyFor, prepareUndo, setHistoryHome, undoChanges } from ${JSON.stringify(new URL('../spqr-engine/history.mjs', import.meta.url).href)}
    const [engine, folder] = process.argv.slice(1)
    const big = () => randomBytes(1_200_000)
    const undo = async () => {
      const history = await historyFor(folder)
      const { created, seen } = await changesIn(history)
      return undoChanges(history, null, created, seen)
    }
    process.chdir(folder)
    const before = big(), mine = big()
    fs.writeFileSync('big.bin', before)
    fs.writeFileSync('small.txt', 'before')
    setHistoryHome(engine)
    await prepareUndo(folder)
    fs.writeFileSync('big.bin', mine)
    fs.writeFileSync('small.txt', 'mine')
    fs.writeFileSync('made.bin', big())
    await assert.rejects(undo(), /^Error: Nothing was undone, because there is not enough free space/)
    assert.deepEqual(fs.readdirSync('.').sort(), ['big.bin', 'made.bin', 'small.txt'])
    assert.ok(fs.readFileSync('big.bin').equals(mine))
    assert.equal(fs.readFileSync('small.txt', 'utf8'), 'mine')
    fs.rmSync('made.bin')
    assert.equal(await undo(), null)
    assert.ok(fs.readFileSync('big.bin').equals(before))
  `

  const { status, stderr } = spawnSync(
    'bwrap',
    [
      ...['--dev-bind', '/', '/', '--size', '3000000', '--tmpfs', folder],
      ...[process.execPath, '--input-type=module', '-e', script, engine, folder]
    ],
    { encoding: 'utf8' }
  )

  assert.equal(status, 0, stderr)
})

test('an undo that may not write somewhere changes nothing at all', async () => {
  write('a.txt', 'one\n')
  write('sub/b.txt', 'one\n')
  await prepareUndo(folder)
  write('a.txt', 'two\n')
  write('sub/b.txt', 'two\n')
  write('new.txt')
  fs.chmodSync(at('sub'), 0o555)

  try {
    await assert.rejects(undoAll(), /Nothing was undone, because SPQR may not write .*sub\/b\.txt/)
    assert.deepEqual([read('a.txt'), fs.existsSync(at('new.txt'))], ['two\n', true])
  } finally {
    fs.chmodSync(at('sub'), 0o755)
  }

  assert.deepEqual(await undoAll(), { ok: true })
})

test('a new link counts as one line, and what it points to is never read', async () => {
  await prepareUndo(folder)
  fs.writeFileSync(path.join(root, 'secret.txt'), 'one\ntwo\nthree\n')
  fs.symlinkSync(path.join(root, 'secret.txt'), at('link'))
  assert.deepEqual((await list()).files.map(file => [file.path, file.added]), [['link', 1]])
})

test('two names of one new file are both undone', async () => {
  write('a.txt')
  await prepareUndo(folder)
  write('new.txt')
  fs.linkSync(at('new.txt'), at('other.txt'))
  assert.deepEqual(await undoAll(), { ok: true })
  assert.deepEqual(await rows(), [])
})

test('a moved or renamed folder keeps its undo copy, also through a clean-up', async () => {
  const moved = path.join(root, 'elsewhere', 'renamed')

  write('a.txt', 'one\n')
  await prepareUndo(folder)
  write('a.txt', 'two\n')
  fs.mkdirSync(path.dirname(moved))
  fs.renameSync(folder, moved)

  const old = folder

  setHistoryHome(engine)
  await forgetHistories(kept => kept === old)
  folder = moved
  await prepareUndo(folder)
  assert.deepEqual(await rows(), ['M a.txt'])
  await forgetHistories(kept => kept !== old)
  assert.equal(stores().length, 1)
  await undoAll()
  assert.equal(read('a.txt'), 'one\n')

  write('a.txt', 'three\n')
  fs.renameSync(moved, old)
  fs.symlinkSync(old, moved)
  folder = old
  assert.deepEqual(await rows(), ['M a.txt'])
})

test('a folder that may be a moved one is asked about, and a copied one is new', async () => {
  const copy = path.join(root, 'copy')
  const [id] = [await prepareUndo(folder)].map(() => stores()[0])
  const notes = path.join(store(), id, 'spqr.json')
  const saved = fs.readFileSync(notes, 'utf8')
  const old = folder
  const unsure = /may be the one that was at .*project/

  fs.cpSync(folder, copy, { recursive: true })
  folder = copy
  await prepareUndo(folder)
  assert.equal(stores().length, 2)
  await forgetHistories(kept => kept === old)

  fs.renameSync(old, path.join(root, 'moved'))
  fs.mkdirSync(old)
  folder = path.join(root, 'moved')
  await assert.rejects(prepareUndo(folder), unsure)
  assert.match((await list()).plain?.problem ?? '', unsure)
  fs.rmdirSync(old)

  for (const other of [{ born: '1' }, { dev: '1' }]) {
    fs.writeFileSync(notes, JSON.stringify({ ...JSON.parse(saved), ...other }))
    await assert.rejects(prepareUndo(folder), unsure)
  }

  const { stat } = fs.promises

  // A disk that does not record when a folder was made.
  const spy = vi.spyOn(fs.promises, 'stat').mockImplementation((async (file: string, options: { bigint: true }) =>
    Object.assign(await stat(file, options), { birthtimeNs: 0n })) as unknown as typeof stat)

  fs.writeFileSync(notes, JSON.stringify({ ...JSON.parse(saved), born: '0' }))
  await assert.rejects(prepareUndo(folder), unsure)
  spy.mockRestore()

  fs.writeFileSync(notes, saved)
  fs.renameSync(folder, path.join(root, 'kept'))
  folder = path.join(root, 'other', path.basename(old))
  fs.mkdirSync(folder, { recursive: true })
  await assert.rejects(prepareUndo(folder), unsure)

  await forgetHistories(() => false)
  await prepareUndo(folder)
  assert.deepEqual(await rows(), [])
})
