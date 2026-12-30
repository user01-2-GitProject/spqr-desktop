// What an agent shows the user in the Preview window. An agent names a file of the project in its
// answer as [[show: path]] on a line of its own; the user never sees that line. When an agent names
// nothing, the newest visual file that changed during the turn is shown. Paths and files come from
// an agent, so everything here is limited to real files inside the project folder.

import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

import { isWithin, standIns } from './brains/process.mjs'

export const SHOW_HINT =
  'If your result can be looked at (an HTML page, image, PDF or Markdown file in this project), end your answer ' +
  'with a line of its own like [[show: path/to/file.html]]. SPQR opens that file for the user and hides the line. ' +
  'Pages are shown without internet, so keep their scripts, styles and images in the project.'

export const MAX_FILE_BYTES = 50 * 1024 * 1024
const MAX_SCANNED = 20_000
const MAX_LISTED = 40
const MAX_SHOWN = 6
const SCAN_MS = 1000
const SKIPPED_DIRS = new Set(['node_modules', '__pycache__', 'venv'])

const KINDS = {
  html: ['.html', '.htm'],
  image: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.svg'],
  pdf: ['.pdf'],
  markdown: ['.md', '.markdown']
}

/** 'html', 'image', 'pdf' or 'markdown', or null for a file the window can not show. */
export function visualKind(file) {
  const ext = path.extname(file).toLowerCase()

  return Object.keys(KINDS).find(kind => KINDS[kind].includes(ext)) ?? null
}

const refuse = (code, message) => Object.assign(new Error(message), { code })

/**
 * Open a file an agent or its page named, for reading. Refused with a code: 'missing', 'outside'
 * (also through a link), 'special' (not a plain file) or 'large'. What was opened is checked, not
 * only the name, so swapping a folder for a link in between does not help.
 */
export async function openInside(project, named) {
  const root = await fs.realpath(project)
  const wanted = path.resolve(root, named)
  let file

  if (!isWithin(wanted, root)) throw refuse('outside', 'That file is outside the project')

  try {
    const real = await fs.realpath(wanted)

    if (!isWithin(real, root)) throw refuse('outside', 'That file is outside the project')
    file = await fs.open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (error) {
    throw error.code === 'outside' ? error : refuse('missing', 'That file is not there')
  }

  try {
    const stat = await file.stat()
    const opened = await fs.readlink(`/proc/self/fd/${file.fd}`)

    if (!isWithin(opened, root)) throw refuse('outside', 'That file is outside the project')
    if (!stat.isFile()) throw refuse('special', 'That is not a plain file')
    if (stat.size > MAX_FILE_BYTES) throw refuse('large', 'That file is too large to show')

    return { file, stat, path: opened }
  } catch (error) {
    await file.close()
    throw error
  }
}

/** Whether a page only works after a build step: its scripts are sources no browser can run. */
export const needsBuild = html => /<script\b[^>]*\bsrc\s*=\s*["']?[^"'>\s]+\.(?:tsx?|jsx|vue|svelte)\b/i.test(html)

async function readStart(project, named, bytes = 65_536) {
  const { file } = await openInside(project, named)

  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(bytes), 0, bytes, 0)

    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await file.close()
  }
}

/** Whether a project has web sources but no page that opens on its own. */
export async function projectNeedsBuild(project) {
  const read = name => readStart(project, name).catch(() => null)
  const page = await read('index.html')

  if (page !== null) return needsBuild(page)

  try {
    const { scripts } = JSON.parse(await read('package.json'))

    return Boolean(scripts?.dev || scripts?.start || scripts?.build)
  } catch {
    return false
  }
}

// `project` is a real path here.
async function describe(project, named) {
  const kind = visualKind(named)

  if (!kind) return null

  try {
    const { file } = await openInside(project, named)

    await file.close()
  } catch {
    return null
  }

  return {
    path: path.relative(project, path.resolve(project, named)),
    kind,
    ...(kind === 'html' && needsBuild(await readStart(project, named)) && { needsBuild: true })
  }
}

const OPENING = '[[show:'
const LINE = /^[ \t*_`]*\[\[show:[ \t]*(.+?)[ \t]*\]\][ \t*_`]*$/i

/** Takes the [[show: ...]] lines out of streamed text. Only the start of a line is ever held back. */
export function showFilter(onShow = () => {}) {
  let line = ''
  let passing = false

  const undecided = () => {
    const start = line.replace(/^[ \t*_`]+/, '').toLowerCase()

    return line.length < 2000 && (OPENING.startsWith(start) || start.startsWith(OPENING))
  }

  const finish = () => {
    const named = !passing && line.match(LINE)?.[1]

    if (named) onShow(named)

    const out = named ? null : line

    line = ''
    passing = false

    return out
  }

  return {
    push(piece) {
      let out = ''

      for (const part of piece.split(/(?<=\n)/)) {
        const ended = part.endsWith('\n')

        line += ended ? part.slice(0, -1) : part

        if (ended) {
          const text = finish()

          if (text !== null) out += `${text}\n`
        } else if (passing || !undecided()) {
          passing = true
          out += line
          line = ''
        }
      }

      return out
    },
    end: () => finish() ?? ''
  }
}

/** An answer as the user reads it. */
export function withoutShown(text) {
  let found = false
  const filter = showFilter(() => (found = true))
  const out = filter.push(text) + filter.end()

  return found ? out.trimEnd() : out
}

// Every file of the project with a mark that changes when the file does. Links are not followed.
async function snapshot(project) {
  const files = new Map()
  const own = new Set(standIns())
  const folders = [project]

  for (const folder of folders) {
    for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(folder, entry.name)

      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name)) folders.push(full)
      } else if (entry.isFile() && !own.has(full)) {
        const stat = await fs.lstat(full).catch(() => null)

        if (stat) files.set(path.relative(project, full), { mark: `${stat.ino}:${stat.ctimeMs}:${stat.size}`, at: stat.mtimeMs })
        if (files.size >= MAX_SCANNED) return { files, complete: false }
      }
    }
  }

  return { files, complete: true }
}

function compare(before, now) {
  const changes = []

  for (const [file, { mark, at }] of now.files) {
    const old = before.files.get(file)

    if (old?.mark !== mark) changes.push({ path: file, change: old ? 'changed' : 'new', at })
  }

  if (before.complete && now.complete) {
    for (const file of before.files.keys()) {
      if (!now.files.has(file)) changes.push({ path: file, change: 'deleted', at: Date.now() })
    }
  }

  return changes.sort((a, b) => b.at - a.at)
}

/**
 * Follow one turn: what its agent names, and with `edits` also what changes in the project.
 * `work` is plain data for the saved chat; `onChange` runs whenever it has changed.
 */
export async function followTurn({ project, agent, task, edits, onChange }) {
  const root = await fs.realpath(project).catch(() => null)
  const before = edits && root ? await snapshot(root) : null
  const work = { project: root, agent, task: task.slice(0, 200), state: 'working', started: Date.now() / 1000, ended: null }
  const named = new Map()
  let timer = null
  let last = ''
  let queue = Promise.resolve()

  Object.assign(work, { changed: { total: 0, files: [], complete: true }, shown: [] })

  async function look() {
    if (!root) return

    const now = before && (await snapshot(root))
    const changes = before ? compare(before, now) : []
    const visual = changes.filter(c => c.change !== 'deleted' && visualKind(c.path))
    const pages = visual.filter(c => visualKind(c.path) !== 'markdown')
    const picked = named.size
      ? [...named].map(([file, at]) => ({ path: file, at })).reverse()
      : (pages.length ? pages : visual)
    const shown = []

    for (const { path: file, at } of picked.slice(0, MAX_SHOWN)) {
      const item = await describe(root, file)

      if (item && !shown.some(s => s.path === item.path)) shown.push({ ...item, at: at / 1000 })
    }

    work.changed = {
      total: changes.length,
      files: changes.slice(0, MAX_LISTED).map(({ path: file, change }) => ({ path: file, change })),
      complete: !before || (before.complete && now.complete)
    }
    work.shown = shown
  }

  const update = () => {
    queue = queue.then(look).then(() => {
      const next = JSON.stringify([work.changed, work.shown])

      if (next !== last) onChange()
      last = next
    })

    return queue
  }

  // A slow scan of a large project makes the next one wait longer.
  const again = (pause = SCAN_MS) => {
    timer = setTimeout(async () => {
      const started = Date.now()

      await update()
      if (timer) again(Math.max(SCAN_MS, 4 * (Date.now() - started)))
    }, pause)
  }

  if (before) again()

  return {
    work,
    show(file) {
      named.delete(file)
      named.set(file, Date.now())
      void update()
    },
    async end(state) {
      clearTimeout(timer)
      timer = null
      await update()
      work.state = state
      work.ended = Date.now() / 1000

      return work
    }
  }
}

/** The saved form of a turn's work, or undefined for anything else. */
export function cleanWork(work) {
  if (!work || typeof work !== 'object' || typeof work.agent !== 'string' || !Array.isArray(work.shown)) return undefined

  return {
    project: typeof work.project === 'string' ? work.project : null,
    agent: work.agent,
    task: String(work.task ?? ''),
    state: ['finished', 'stopped', 'failed'].includes(work.state) ? work.state : 'stopped',
    started: Number(work.started) || 0,
    ended: Number(work.ended) || 0,
    changed: {
      total: Number(work.changed?.total) || 0,
      files: (Array.isArray(work.changed?.files) ? work.changed.files : []).filter(f => typeof f?.path === 'string'),
      complete: work.changed?.complete !== false
    },
    shown: work.shown.filter(s => typeof s?.path === 'string' && visualKind(s.path))
  }
}

/** The results of a chat, newest first, each file once. */
export function resultsOf(works) {
  const results = new Map()

  for (const work of works.toReversed()) {
    for (const item of work.shown) {
      if (!results.has(item.path)) results.set(item.path, { ...item, agent: work.agent })
    }
  }

  return [...results.values()].slice(0, 20)
}
