// Undo for project folders without git: a private copy of the folder as it was at the last Keep.
//
// Each folder gets a git directory in SPQR's own data folder. It holds an index (names, modes and
// hashes) and one object per file (the contents), no commits. Keep builds a new one and swaps it in,
// so a crash leaves either the old or the new copy, and older versions are gone. The project folder
// is only the work tree: nothing is written there but what an undo restores.

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

import { isWithin, standIns } from './brains/process.mjs'

export const LIMITS = { files: 20_000, bytes: 500_000_000, ms: 60_000, free: 200_000_000 }

// Installed by a tool from a list that is in the folder, and often larger than all the rest.
const DEPENDENCIES = ['node_modules', 'bower_components', '.venv', 'venv', '__pycache__']
const EXCLUDES = DEPENDENCIES.flatMap(name => ['-x', `${name}/`])
const MAX_OUTPUT = 64 * 1024 * 1024
const NOTES = 'spqr.json'

// The user's and the project's settings are never read, and these attributes outrank the project's:
// every file is stored and restored byte for byte.
const ATTRIBUTES = '* -text -ident -filter !eol !crlf !working-tree-encoding !diff\n'
const SETTINGS = {
  'core.attributesfile': '/dev/null',
  'core.bare': 'false',
  'core.compression': '1',
  'core.excludesfile': '/dev/null',
  'core.filemode': 'true',
  'core.fsmonitor': 'false',
  'core.fsyncmethod': 'batch',
  'core.hookspath': '/dev/null',
  'core.protecthfs': 'false',
  'core.protectntfs': 'false',
  'gc.auto': '0'
}

let home = null
const problems = new Map()
const queues = new Map()
const editors = new Set()

const storeOf = folder => path.join(home, createHash('sha256').update(folder).digest('hex').slice(0, 32))
const refuse = text => Object.assign(new Error(text), { plain: true })

/** Where the copies live. Until this is called no folder has one, as in the Hermes app. */
export function setHistoryHome(engineHome) {
  home = path.join(engineHome, 'history')

  try {
    for (const name of fs.existsSync(home) ? fs.readdirSync(home) : []) {
      const file = path.join(home, name)
      const current = file.replace(/\.old$/, '')

      if (current !== file && !fs.existsSync(current)) fs.renameSync(file, current)
      else if (/\.(old|tmp-\w+)$/.test(name)) fs.rmSync(file, { recursive: true, force: true })
    }
  } catch (error) {
    console.error(`[spqr-engine] could not clean up the undo copies: ${error?.message || error}`)
  }
}

function environment(store, folder) {
  const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
  const settings = Object.entries(SETTINGS).flatMap(([key, value], i) => [
    [`GIT_CONFIG_KEY_${i}`, key],
    [`GIT_CONFIG_VALUE_${i}`, value]
  ])

  return {
    ...Object.fromEntries([...inherited, ...settings]),
    GIT_CONFIG_COUNT: String(Object.keys(SETTINGS).length),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_DIR: store,
    GIT_LITERAL_PATHSPECS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_WORK_TREE: folder,
    LC_ALL: 'C'
  }
}

function run(program, args, { input, ...options }) {
  return new Promise((resolve, reject) => {
    const child = execFile(program, args, { maxBuffer: MAX_OUTPUT, ...options }, (error, stdout, stderr) =>
      error ? reject(Object.assign(error, { stderr: String(stderr) })) : resolve(stdout)
    )

    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

const git = (store, folder, args, { until, ...options } = {}) =>
  run('/bin/sh', ['-c', 'umask 077; exec git "$@"', 'sh', ...args], {
    cwd: folder,
    env: environment(store, folder),
    timeout: until ? Math.max(1, until - Date.now()) : LIMITS.ms,
    ...options
  })

function explain(error) {
  const text = `${error?.message} ${error?.stderr}`

  if (error?.plain) return error
  if (error?.killed) return tooSlow()
  if (error?.code === 'ENOSPC' || /No space left/.test(text)) return refuse('There is not enough free space on this computer to save a copy of this folder.')

  return refuse(`SPQR could not save a copy of this folder: ${String(error?.stderr || error?.message || error).trim()}`)
}

const tooSlow = () => refuse(`Saving a copy of this folder takes longer than ${LIMITS.ms / 1000} seconds.`)

/** Whether git itself finds a repository here. A broken one counts: SPQR leaves it alone. */
async function ownRepository(folder) {
  try {
    await run('git', ['rev-parse', '--git-dir'], { cwd: folder, env: { ...process.env, LC_ALL: 'C' }, timeout: 10_000 })

    return 'yes'
  } catch (error) {
    if (error.code === 'ENOENT') throw refuse('The program "git" is not installed, and SPQR needs it to save a copy of this folder.')

    const none = /not a git repository \(or any/.test(error.stderr)
    const damaged = await fsp.readdir(path.join(folder, '.git')).then(names => names.length > 0, () => false)

    return none && !damaged ? null : 'broken'
  }
}

async function realFolder(folder) {
  try {
    return await fsp.realpath(folder)
  } catch {
    throw refuse(`The folder ${folder} is missing.`)
  }
}

// One at a time per folder, whichever chat or window asks.
function queued(store, job) {
  const turn = (queues.get(store) || Promise.resolve()).then(job)
  const settled = turn.catch(() => {})

  queues.set(store, settled)
  void settled.then(() => queues.get(store) === settled && queues.delete(store))

  return turn
}

// Names that are not valid text can not be shown or sent back, so such files are left out.
const readableName = name => !name.includes('\ufffd')

async function scan(folder, { until, nested }) {
  const own = new Set(standIns())
  const found = { bytes: 0, files: [], leftOut: [], modes: {} }

  const addFile = async name => {
    const file = path.join(folder, name)
    const stat = await fsp.lstat(file).catch(() => null)

    if (!stat || own.has(file)) return
    if (stat.isFile()) {
      if (!(await fsp.access(file, fs.constants.R_OK).then(() => true, () => false))) return found.leftOut.push(name)
      found.modes[name] = stat.mode & 0o7777
      found.bytes += stat.size
    }

    found.files.push(name)
  }

  const visit = async below => {
    if (Date.now() >= until) throw tooSlow()

    let entries

    try {
      entries = await fsp.readdir(path.join(folder, below), { withFileTypes: true })
    } catch (error) {
      if (!below) throw error
      if (error.code !== 'ENOENT') found.leftOut.push(below)

      return
    }

    const repository = entries.find(entry => entry.name === '.git')

    if (below && repository && (repository.isFile() || fs.existsSync(path.join(folder, below, '.git', 'HEAD')))) {
      if (nested) return
      throw refuse(`There is a git project inside this folder (${below.slice(0, -1)}), and SPQR leaves those alone. Open that folder as a project of its own to undo changes in it.`)
    }

    if (below) found.modes[below] = (await fsp.lstat(path.join(folder, below))).mode & 0o7777

    const names = entries.filter(entry => entry.isFile() || entry.isSymbolicLink()).map(entry => below + entry.name)

    found.leftOut.push(...names.filter(name => !readableName(name)))
    if (found.files.length + names.length > LIMITS.files) {
      throw refuse(`This folder has more than ${LIMITS.files.toLocaleString('en-US')} files, too many for SPQR to save a copy of.`)
    }
    await Promise.all(names.filter(readableName).map(addFile))
    if (found.bytes > LIMITS.bytes) {
      throw refuse(`This folder is larger than ${LIMITS.bytes / 1_000_000} MB, too much for SPQR to save a copy of.`)
    }

    for (const entry of entries.filter(item => item.isDirectory() && item.name !== '.git' && !DEPENDENCIES.includes(item.name))) {
      if (readableName(entry.name)) await visit(`${below}${entry.name}/`)
      else found.leftOut.push(`${below}${entry.name}/`)
    }
  }

  await visit('')

  return found
}

// What stays the same when a folder is moved or renamed. A number alone is used again for a new
// folder once the old one is deleted; the time of creation tells those apart.
async function identityOf(folder) {
  const { birthtimeNs, dev, ino } = await fsp.stat(folder, { bigint: true })

  return { born: String(birthtimeNs), dev: String(dev), ino: String(ino) }
}

const readNotes = async store => JSON.parse(await fsp.readFile(path.join(store, NOTES), 'utf8'))

// A stand-in hides the user's own file of that name for the length of a turn; the saved one stays.
async function carryHidden(store, next, folder, modes) {
  if (!fs.existsSync(store)) return

  const saved = await readNotes(store)

  for (const name of standIns().filter(file => isWithin(file, folder)).map(file => path.relative(folder, file))) {
    const [mode, hash] = (await git(store, folder, ['ls-files', '-s', '-z', '--', name])).split(/[ \t]/)

    if (hash) {
      const input = await git(store, folder, ['cat-file', 'blob', hash], { encoding: 'buffer' })

      await git(next, folder, ['hash-object', '-w', '--stdin'], { input })
      await git(next, folder, ['update-index', '--add', '--cacheinfo', `${mode},${hash},${name}`])
      modes[name] = saved.modes[name]
    }
  }
}

async function save(store, folder, { nested = false, unchanged } = {}) {
  const until = Date.now() + LIMITS.ms
  let next

  try {
    await fsp.mkdir(home, { recursive: true, mode: 0o700 })
    const identity = await identityOf(folder)
    const { bytes, files, leftOut, modes } = await scan(folder, { nested, until })
    const disk = await fsp.statfs(home)

    if (disk.bavail * disk.bsize < bytes + LIMITS.free) throw Object.assign(new Error(), { code: 'ENOSPC' })

    next = await fsp.mkdtemp(`${store}.tmp-`)
    await git(next, folder, ['init', '-q', '--template='], { until })
    await fsp.mkdir(path.join(next, 'info'), { recursive: true, mode: 0o700 })
    await fsp.writeFile(path.join(next, 'info', 'attributes'), ATTRIBUTES)
    await git(next, folder, ['update-index', '--add', '--remove', '-z', '--stdin'], { input: files.join('\0'), until })
    await carryHidden(store, next, folder, modes)
    await fsp.writeFile(path.join(next, NOTES), JSON.stringify({ ...identity, folder, keptAt: Date.now(), leftOut, modes }))

    if (unchanged && !(await unchanged())) {
      await fsp.rm(next, { recursive: true, force: true })

      return false
    }

    if (fs.existsSync(store)) fs.renameSync(store, `${store}.old`)
    fs.renameSync(next, store)
    problems.delete(store)
    await fsp.rm(`${store}.old`, { recursive: true, force: true })

    return true
  } catch (error) {
    if (next) await fsp.rm(next, { recursive: true, force: true })
    throw explain(error)
  }
}

/**
 * A folder without a copy may be one that was moved or renamed. Its copy comes along when that is
 * certain. When it only may be so, this throws: a new copy would accept its open changes unseen.
 */
async function takeOver(store, folder) {
  if (fs.existsSync(store) || !fs.existsSync(home)) return

  const mine = await identityOf(folder)
  const unsure = []

  for (const name of (await fsp.readdir(home)).filter(entry => /^[0-9a-f]{32}$/.test(entry))) {
    const from = path.join(home, name)
    const notes = await readNotes(from).catch(() => null)

    if (!notes) continue

    const now = await fsp.realpath(notes.folder).catch(error => (['ENOENT', 'ENOTDIR'].includes(error.code) ? null : notes.folder))
    const gone = now === null || now === folder
    const same = mine.born !== '0' && Object.keys(mine).every(key => notes[key] === mine[key])

    if (same && gone) {
      await queued(from, async () => {
        await fsp.writeFile(path.join(from, `${NOTES}.new`), JSON.stringify({ ...notes, folder }))
        await fsp.rename(path.join(from, `${NOTES}.new`), path.join(from, NOTES))
        await fsp.rename(from, store)
      })

      return
    }

    if (same || (gone && (notes.ino === mine.ino || path.basename(notes.folder) === path.basename(folder)))) unsure.push(notes.folder)
  }

  if (unsure.length) {
    throw refuse(`This folder may be the one that was at ${unsure[0]}. SPQR is not certain, so it does not use the undo copy of that one here, and changes made since then would go unseen. Put the folder back there, or delete that project in SPQR to start again from how this folder is now.`)
  }
}

const forget = store => queued(store, () => fsp.rm(store, { recursive: true, force: true }))

/** Make sure changes in this folder can be undone, or throw why they can not, in words for the user. */
export async function prepareUndo(folder) {
  if (!home) return

  const real = await realFolder(folder)
  const store = storeOf(real)

  try {
    const repository = await ownRepository(real)

    if (repository === 'broken') throw refuse('This folder belongs to a git project that git can not read.')
    if (repository) await forget(store)
    else {
      await queued(store, async () => {
        await takeOver(store, real)
        if (!fs.existsSync(store)) await save(store, real)
      })
    }
  } catch (error) {
    problems.set(store, error.message)
    throw error
  }
}

/** The private copy of a folder, or null when the folder has git of its own (or this is Hermes). */
export async function historyFor(folder) {
  if (!home) return null

  try {
    const real = await realFolder(folder)
    const store = storeOf(real)

    if (await ownRepository(real)) return null
    if (!fs.existsSync(store)) await queued(store, () => takeOver(store, real))

    return {
      env: environment(store, real),
      folder: real,
      problem: problems.get(store) ?? null,
      ready: fs.existsSync(store),
      store
    }
  } catch (error) {
    return { env: null, folder, problem: error.message, ready: false, store: null }
  }
}

const requireCopy = history => {
  if (!history.ready) throw new Error(history.problem || 'SPQR has no saved copy of this folder, so there is nothing to go back to.')
}

// Differs when the file does, also when it is written again with the same size.
async function stateOf(folder, { path: name, status }) {
  const stat = await fsp.lstat(path.join(folder, name), { bigint: true }).catch(() => null)

  return [name, status, stat?.ino, stat?.mode, stat?.size, stat?.mtimeNs, stat?.ctimeNs].map(String)
}

const digest = states => createHash('sha256').update(JSON.stringify(states)).digest('hex')

// One mark per listed file, over that file and what is listed below it.
function marks(states) {
  const below = new Map(states.map(([name]) => [name, []]))

  for (const state of states) {
    for (let name = state[0]; name !== '.'; name = path.dirname(name)) below.get(name)?.push(state)
  }

  return new Map([...below].map(([name, list]) => [name, digest(list)]))
}

const parts = text => text.split('\0').filter(Boolean)

/** What differs from the copy: changed files, new files, and what the copy does not cover. */
export async function changesIn(history, file) {
  requireCopy(history)

  const { folder, store } = history
  const only = ['--', ...(file ? [file] : [])]
  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '-z']
  const own = new Set(standIns())
  const theirs = name => !own.has(path.join(folder, name))
  const [statuses, others, dependencies, notes] = await Promise.all([
    git(store, folder, [...diff, '--name-status', ...only]).then(parts),
    git(store, folder, ['ls-files', '-o', '-z', ...EXCLUDES, ...only]).then(parts),
    git(store, folder, ['ls-files', '-o', '-i', '--directory', '-z', ...EXCLUDES, ...only]).then(parts),
    readNotes(store)
  ])
  const names = []

  for (let i = 0; i + 1 < statuses.length; i += 2) {
    if (theirs(statuses[i + 1])) names.push({ path: statuses[i + 1], status: statuses[i] === 'D' ? 'D' : 'M' })
  }

  const uncovered = new Set([
    ...notes.leftOut.filter(name => fs.lstatSync(path.join(folder, name), { throwIfNoEntry: false })),
    ...dependencies.filter(name => DEPENDENCIES.includes(path.basename(name))),
    ...others.filter(name => name.endsWith('/') || !readableName(name))
  ])
  const created = others.filter(
    name => !uncovered.has(name) && ![...uncovered].some(dir => dir.endsWith('/') && name.startsWith(dir)) && theirs(name)
  )

  // Taken before the contents are read: what changes after this no longer matches at Keep or Undo.
  const listed = [...names, ...created.map(name => ({ path: name, status: '?' }))]
  const states = await Promise.all(listed.map(entry => stateOf(folder, entry)))
  const counts = parts(await git(store, folder, [...diff, '--numstat', ...only]))
  const lines = new Map(
    counts.map(entry => {
      const [added, removed, ...name] = entry.split('\t')

      return [name.join('\t'), { added: Number(added) || 0, removed: Number(removed) || 0 }]
    })
  )

  return {
    changed: names.map(entry => ({ ...entry, added: 0, removed: 0, ...lines.get(entry.path) })),
    created,
    keptAt: notes.keptAt,
    marks: marks(states),
    leftOut: [...uncovered].sort(),
    modes: notes.modes,
    seen: digest(states),
    states
  }
}

/** Note that an agent may change files in this folder, until the returned function is called. */
export function startEditing(folder) {
  const editor = { folder: fs.existsSync(folder) ? fs.realpathSync(folder) : folder }

  editors.add(editor)

  return () => editors.delete(editor)
}

const isEdited = folder =>
  [...editors].some(editor => isWithin(editor.folder, folder) || isWithin(folder, editor.folder))

/**
 * Keep: the folder as it is now becomes what an undo goes back to, if that is still what the list
 * with this `seen` showed. Returns why not, or null.
 */
export function keepChanges(history, seen) {
  requireCopy(history)

  const { folder, store } = history
  const unchanged = async () => (await changesIn(history)).seen === seen

  if (isEdited(folder)) return Promise.resolve('working')

  return queued(store, async () =>
    (await unchanged()) && (await save(store, folder, { nested: true, unchanged })) ? null : 'changed'
  )
}

const kindOf = file => fsp.lstat(file).catch(() => null)

async function holdsFiles(dir) {
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || (await holdsFiles(path.join(dir, entry.name)))) return true
  }

  return false
}

// git would delete whatever stands where it restores a file: a folder with everything in it, or a
// file or link in place of a folder. The parent folders that are gone are added to `missing`.
async function isBlocked(folder, name, missing) {
  const above = name.split('/').slice(0, -1).map((_, i, all) => `${all.slice(0, i + 1).join('/')}/`)

  for (const dir of above) {
    const stat = await kindOf(path.join(folder, dir.slice(0, -1)))

    if (!stat) missing.add(dir)
    else if (!stat.isDirectory()) return true
  }

  const file = path.join(folder, name)

  return Boolean((await kindOf(file))?.isDirectory() && (await holdsFiles(file)))
}

async function setMode(file, mode) {
  if (mode === undefined) return

  const handle = await fsp.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)

  try {
    await handle.chmod(mode)
  } finally {
    await handle.close()
  }
}

async function removeEmpty(dir) {
  for (const name of await fsp.readdir(dir)) await removeEmpty(path.join(dir, name))
  await fsp.rmdir(dir)
}

// Takes away what stands at `name`, unless it is no longer what the list showed.
async function takeAway(folder, name, state) {
  const file = path.join(folder, name)
  const stat = await kindOf(file)

  if (!stat) return true

  if (stat.isDirectory()) {
    return removeEmpty(file).then(
      () => true,
      error => {
        if (['ENOTEMPTY', 'ENOTDIR'].includes(error.code)) return false
        throw error
      }
    )
  }

  // Without the change time: removing another hard link to the same file moves it.
  const now = await stateOf(folder, { path: name, status: state[1] })

  if (now.slice(0, -1).join('\0') !== state.slice(0, -1).join('\0')) return false
  await fsp.unlink(file)

  return true
}

/**
 * Undo one file, or all with `file` null, if that is still what the list with this `seen` showed.
 * Of the new files only those in `confirmed` are deleted. Returns why something was left, or null.
 */
export function undoChanges(history, file, confirmed, seen) {
  requireCopy(history)

  return queued(history.store, async () => {
    const { folder, store } = history
    const { changed, created, modes, seen: now, states } = await changesIn(history, file)

    if (isEdited(folder)) return 'working'
    if (now !== seen) return 'changed'

    const listed = new Map(states.map(state => [state[0], state]))
    const missing = new Set()
    const [restored, blocked, failed] = [[], [], []]
    let refused = null

    const clear = async name => {
      try {
        if (await takeAway(folder, name, listed.get(name))) return true
        refused = 'changed'
      } catch (error) {
        failed.push(error)
      }

      return false
    }

    for (const name of created.filter(entry => confirmed.includes(entry))) await clear(name)

    for (const { path: name } of changed) {
      if (await isBlocked(folder, name, missing)) blocked.push(name)
      else if (await clear(name)) restored.push(name)
    }

    // Without -f git leaves a file alone that was written after the old one was taken away.
    if (restored.length) {
      await git(store, folder, ['checkout-index', '-z', '--stdin'], { input: restored.join('\0') }).catch(error => {
        if (!String(error.stderr).trim().split('\n').every(line => line.endsWith('already exists, no checkout'))) throw error
        refused = 'changed'
      })
    }

    for (const name of [...restored, ...[...missing].sort().reverse()]) {
      const stat = await kindOf(path.join(folder, name))

      if (stat && !stat.isSymbolicLink()) await setMode(path.join(folder, name), modes[name])
    }

    if (failed.length) throw failed[0]

    if (blocked.length) {
      throw new Error(`Not undone, because something else has taken the place: ${blocked.join(', ')}. Undo or move that first.`)
    }

    return refused
  })
}

/** Remove the copies of folders for which `keep` says no. The folders themselves are not touched. */
export async function forgetHistories(keep) {
  for (const name of home && fs.existsSync(home) ? fs.readdirSync(home) : []) {
    const store = path.join(home, name)
    const notes = await readNotes(store).catch(() => null)

    if (notes && !keep(notes.folder)) await forget(store)
  }
}
