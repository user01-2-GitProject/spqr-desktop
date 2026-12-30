// SPQR chat sessions use the compatible session RPC contract (session.create,
// prompt.submit, then message.* events) and route each turn to the selected agent.

import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { storeBase64, storeCopy } from './attachments.mjs'
import { accessRefusal, makeBrain, SPECS } from './brains/cli.mjs'
import { clearPlaceholders, isWithin, projectRefusal } from './brains/process.mjs'
import { prepareUndo, setHistoryHome, startEditing } from './history.mjs'
import { startScript } from './running.mjs'
import { followTurn, projectNeedsBuild, resultsOf, showFilter, withoutShown } from './shown.mjs'
import { loadSessions, saveSessions } from './store.mjs'

// Every agent that can be the Brain. The chat's model picker lists them; picking one
// switches who answers that chat, and new chats start with the last one picked.
const BRAINS = Object.fromEntries(Object.keys(SPECS).map(id => [id, makeBrain(id)]))

let currentBrain = BRAINS[process.env.SPQR_BRAIN] ? process.env.SPQR_BRAIN : 'opencode'
const brainOf = s => BRAINS[s?.brain] || BRAINS[currentBrain]

const sessions = new Map()
let rowCounter = 0
let storeFile = null

const STOPPED = new Error('Stopped')

// Saved in `resume` when the agent's own memory no longer matches the chat (after a rewind, a
// branch or a stop). The next turn starts a new agent conversation and hands it the transcript.
const REPLAY = 'spqr:replay'
const REPLAY_BYTES = 60_000

const engineHome = () => (storeFile ? path.dirname(storeFile) : path.join(os.tmpdir(), 'spqr-engine'))
const accessOf = value => (value === 'can_edit' ? 'can_edit' : 'read_only')

// Load saved chats from `file` and keep saving there. Without a call, chats live in memory only.
export function initSessions(file) {
  storeFile = file
  clearPlaceholders(engineHome())
  setHistoryHome(engineHome())

  const loaded = loadSessions(file)

  for (const saved of loaded) {
    const id = randomBytes(4).toString('hex')

    sessions.set(id, { ...saved, id, running: false, title: saved.title || '' })

    for (const m of saved.messages) {
      rowCounter = Math.max(rowCounter, m.row)
    }
  }

  if (loaded.length) removeOrphans(new Set(loaded.map(s => s.stored)))
}

// Only the newest chats are saved, so the folders of chats that fell off the list go too.
function removeOrphans(kept) {
  for (const kind of ['attachments', 'agents']) {
    const dir = path.join(engineHome(), kind)
    const names = fs.existsSync(dir) ? fs.readdirSync(dir) : []

    for (const name of names.filter(n => !kept.has(n))) fs.rmSync(path.join(dir, name), { recursive: true, force: true })
  }
}

function persist() {
  if (!storeFile) {
    return
  }

  try {
    saveSessions(storeFile, sessions.values())
  } catch (error) {
    console.error(`[spqr-engine] could not save chats: ${error?.message || error}`)
  }
}

const findSession = id => sessions.get(id) || [...sessions.values()].find(s => s.stored === id)

function getSession(id) {
  const s = findSession(id)

  if (!s) throw new Error('unknown session: session not found')

  return s
}

// Why an agent may not edit in this chat, or null when it may.
const editRefusal = (brain, cwd) =>
  brain.access.includes('can_edit') ? projectRefusal(cwd, engineHome()) : accessRefusal(brain, 'can_edit')

function replayText(messages, text) {
  const lines = []
  let bytes = 0

  for (const m of messages.toReversed()) {
    const files = (m.files || []).filter(file => fs.existsSync(file))
    const attached = files.length ? `\n\nFiles attached to this message:\n${files.join('\n')}` : ''
    const line = `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}${attached}`

    bytes += Buffer.byteLength(line)
    if (bytes > REPLAY_BYTES) break
    lines.unshift(line)
  }

  return lines.length
    ? `This is the conversation so far, for context only:\n\n${lines.join('\n\n')}\n\nThe user's new message:\n\n${text}`
    : text
}

const quoteRef = file => (/^[\w./-]+$/.test(file) ? file : `\`${file}\``)

const COMMANDS = [
  ['/new', 'Start a new chat'],
  ['/resume', 'Open a saved chat'],
  ['/branch', 'Continue from here in a new chat'],
  ['/title', 'Rename this chat'],
  ['/stop', 'Stop the answer in progress'],
  ['/queue', 'Send a message when the current answer is done'],
  ['/status', 'Show the agent, folder and access of this chat'],
  ['/skin', 'Switch the theme'],
  ['/help', 'List these commands']
]

function gitBranch(dir) {
  try {
    const guard = ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null']

    return execFileSync('git', [...guard, '-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf8',
      timeout: 2000,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return null
  }
}

function storedId() {
  const d = new Date()
  const p = n => String(n).padStart(2, '0')

  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}_${randomBytes(3).toString('hex')}`
}

function sessionInfo(s) {
  return {
    model: s.model,
    provider: brainOf(s).id,
    reasoning_effort: '',
    reasoning_effort_wire: '',
    service_tier: '',
    fast: false,
    yolo: false,
    approval_mode: 'off',
    tools: {},
    skills: {},
    access: accessOf(s.access),
    cwd: s.cwd,
    branch: gitBranch(s.cwd),
    project: null,
    profile_name: 'default',
    desktop_contract: 8
  }
}

function summary(s) {
  const last = s.messages.at(-1)

  return {
    current: false,
    id: s.id,
    last_active: s.lastActive,
    message_count: s.messages.length,
    model: s.model,
    preview: last ? last.content.slice(0, 120) : '',
    session_key: s.stored,
    started_at: s.started,
    status: s.running ? 'working' : 'idle',
    title: s.title
  }
}

export function modelOptions(session) {
  const active = brainOf(session)

  return {
    providers: Object.values(BRAINS)
      .filter(b => b.access.length || b.id === active.id)
      .map(b => ({
      slug: b.id,
      name: b.label,
      is_current: b.id === active.id,
      is_user_defined: false,
      models: b.models(),
      total_models: b.models().length,
      source: 'spqr',
      authenticated: true,
      capabilities: Object.fromEntries(b.models().map(m => [m, { fast: false, reasoning: false }])),
      featured_models: []
    })),
    model: session?.model || active.models()[0],
    provider: active.id
  }
}

export function modelInfo() {
  const brain = BRAINS[currentBrain]

  return {
    model: brain.models()[0],
    provider: brain.id,
    auto_context_length: 0,
    config_context_length: 0,
    effective_context_length: 0,
    capabilities: {}
  }
}

export function chatRpc({ broadcast, defaultCwd, getDefaultCwd, childEnv = process.env, brains = BRAINS }) {
  let seq = 0
  const activeTurns = new Map()
  const activePromises = new Set()
  const scheduledTurns = new Map()
  const newChatCwd = cwd => cwd || getDefaultCwd?.() || defaultCwd
  const branches = new Map()
  let nextAccess = 'read_only'
  let nextNoUndo = null
  let closing = false
  const brainFor = s => brains[s?.brain] || brains[currentBrain]
  const event = (type, sessionId, payload = {}) =>
    broadcast({ jsonrpc: '2.0', method: 'event', params: { type, session_id: sessionId, payload, seq: ++seq } })

  const requireIdle = s => {
    if (s.running) throw new Error(`session busy: ${brainFor(s).label} is still answering`)
  }

  const changed = s => {
    persist()
    event('session.info', s.id, sessionInfo(s))
    event('sessions.changed', '')
  }

  function addSession(fields) {
    const now = Date.now() / 1000
    const s = {
      id: randomBytes(4).toString('hex'),
      stored: storedId(),
      brain: currentBrain,
      model: brains[currentBrain].models()[0],
      access: 'read_only',
      title: '',
      messages: [],
      resume: null,
      running: false,
      started: now,
      lastActive: now,
      ...fields
    }

    sessions.set(s.id, s)

    return s
  }

  // What the Preview window shows for a chat: its latest turn, its results and nothing it can't know.
  async function preview(s) {
    const project = projectRefusal(s.cwd, engineHome()) ? null : fs.realpathSync(s.cwd)
    const works = [...s.messages.map(m => m.work), activeTurns.get(s.id)?.follow?.work].filter(
      work => work && project && work.project === project
    )
    const results = resultsOf(works)

    return {
      session_id: s.id,
      project,
      turn: works.at(-1) ?? null,
      results,
      starts: Boolean(project && startScript(project)),
      needs_build: Boolean(project && !results.length && (await projectNeedsBuild(project)))
    }
  }

  let previews = Promise.resolve()
  const previewChanged = s => {
    previews = previews.then(async () => event('spqr.preview', s.id, await preview(s))).catch(() => {})
  }

  const opened = s => ({
    session_id: s.id,
    stored_session_id: s.stored,
    session_key: s.stored,
    message_count: s.messages.length,
    messages: s.messages.map(x => restMessage(s, x)),
    running: s.running,
    info: sessionInfo(s)
  })

  function moveSession(s, folder) {
    requireIdle(s)

    const cwd = path.resolve(String(folder || ''))

    if (!folder || !fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`${folder || 'That'} is not a folder`)
    }

    if (cwd !== s.cwd) {
      s.cwd = cwd
      s.access = 'read_only'
      if (s.resume) s.resume = REPLAY
      changed(s)
    }

    return sessionInfo(s)
  }

  const withoutRefs = text => text.replace(/^@(file|folder|image|url):.*$/gm, '').trim()

  function rewindTo(s, index) {
    s.messages.splice(index)
    s.resume = REPLAY
    s.attachments = []
  }

  // The row a truncating submit or a rewind names, as an index into the chat, or -1.
  function userTurnIndex(s, { row, ordinal }) {
    if (row !== undefined) return s.messages.findIndex(m => m.role === 'user' && m.row === row)

    return s.messages.indexOf(s.messages.filter(m => m.role === 'user')[ordinal])
  }

  function branch(parent, { idempotency_key: key, count, through_message_id: through, title }) {
    const existing = key && sessions.get(branches.get(key))

    if (existing) return opened(existing)

    const at = parent.messages.findIndex(m => m.row === through)
    const end = at >= 0 ? at + 1 : (count ?? parent.messages.length)
    const messages = parent.messages.slice(0, end)

    if (!messages.length) throw new Error('nothing to branch: send a message first')

    const s = addSession({
      cwd: parent.cwd,
      brain: parent.brain,
      model: parent.model,
      access: accessOf(parent.access),
      noUndo: parent.noUndo,
      title: title || (parent.title ? `${parent.title} (branch)` : ''),
      messages: [],
      resume: REPLAY
    })
    const [from, to] = [attachmentsDir(parent), attachmentsDir(s)]
    const moved = text => text.replaceAll(`${from}${path.sep}`, `${to}${path.sep}`)

    if (fs.existsSync(from)) {
      fs.mkdirSync(to, { recursive: true, mode: 0o700 })
      fs.cpSync(from, to, { recursive: true })
    }

    s.messages = messages.map(m => ({
      ...m,
      content: moved(m.content),
      row: ++rowCounter,
      ...(m.files && { files: m.files.map(moved) })
    }))

    if (key) branches.set(key, s.id)
    changed(s)

    return opened(s)
  }

  const attach = (s, file) => {
    s.attachments = [...(s.attachments || []), file]

    return file
  }

  const attachmentsDir = s => path.join(engineHome(), 'attachments', s.stored)
  const agentsDir = s => path.join(engineHome(), 'agents', s.stored)

  // The real path of a file the user picked. A link inside the project that leads out of it is
  // refused: an agent could have put it there under a harmless name.
  function pickedFile(s, picked) {
    const project = fs.realpathSync(s.cwd)
    const named = path.resolve(s.cwd, String(picked))

    if (!fs.existsSync(named)) throw new Error(`${path.basename(named)} is not a file SPQR can read`)

    const real = fs.realpathSync(named)
    const inProject = isWithin(real, project)

    if (!inProject && [project, path.resolve(s.cwd)].some(dir => isWithin(named, dir))) {
      throw new Error(`${path.basename(named)} is a link to a file outside the project. Attach that file itself instead`)
    }

    return { real, inProject }
  }

  // Ends the turn that is running or about to start, and resolves once its processes are gone.
  async function interrupt(s) {
    for (const [timer, pending] of scheduledTurns) {
      if (pending.s === s) {
        clearTimeout(timer)
        scheduledTurns.delete(timer)
        s.running = false
        s.resume = REPLAY
        event('message.complete', s.id, { text: '', status: 'interrupted' })
        changed(s)
      }
    }

    const active = activeTurns.get(s.id)

    active?.controller.abort(STOPPED)
    await active?.done
  }

  // Resolves when the changes of an editing turn can be undone, or the user accepted that they can not.
  async function requireUndo(s, signal) {
    if (accessOf(s.access) !== 'can_edit' || s.noUndo === s.cwd) return

    const refusal = editRefusal(brainFor(s), s.cwd)

    if (refusal) throw new Error(refusal)

    const stopped = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))

    try {
      await Promise.race([prepareUndo(s.cwd), stopped])
    } catch (error) {
      signal.throwIfAborted()
      s.access = 'read_only'
      changed(s)
      throw new Error(`Its changes in this folder could not be undone. ${error.message} This chat is read only now. To let the agent change files anyway, switch it to "Can edit".`)
    }
  }

  async function runTurn(s, text, userRow, controller) {
    let partial = ''
    let follow = null
    s.running = true
    s.lastActive = Date.now() / 1000
    event('message.start', s.id)

    const brain = brainFor(s)
    const say = piece => {
      if (!piece || controller.signal.aborted) return
      partial += piece
      event('message.delta', s.id, { text: piece })
    }

    let stopEditing = null
    let started = false

    try {
      await requireUndo(s, controller.signal)
      if (accessOf(s.access) === 'can_edit') stopEditing = startEditing(s.cwd)

      follow = await followTurn({
        project: s.cwd,
        agent: brain.label,
        task: withoutRefs(s.messages.find(m => m.row === userRow)?.content ?? ''),
        edits: accessOf(s.access) === 'can_edit',
        onChange: () => previewChanged(s)
      })
      activeTurns.get(s.id).follow = follow
      previewChanged(s)

      const visible = showFilter(follow.show)
      const forgotten = s.resume && brain.remembers?.(agentsDir(s)) === false
      const replay = s.resume === REPLAY || forgotten
      const earlier = s.messages.filter(m => m.row < userRow)
      const result = await brain.run({
        text: replay ? replayText(earlier, text) : text,
        cwd: s.cwd,
        access: accessOf(s.access),
        model: s.model,
        resume: replay ? null : s.resume,
        signal: controller.signal,
        env: childEnv,
        home: engineHome(),
        attachments: attachmentsDir(s),
        state: agentsDir(s),
        onStart: () => {
          started = true
        },
        onText: piece => say(visible.push(piece))
      })

      say(visible.end())
      const work = await follow.end('finished')

      s.resume = result.resume
      const answerRow = ++rowCounter
      const answer = withoutShown(result.text) || (result.text && 'The result is in the Preview window.')

      s.messages.push({ role: 'assistant', content: answer, row: answerRow, at: Date.now() / 1000, work })
      event('message.complete', s.id, {
        text: answer,
        usage: {
          model: s.model,
          input: result.usage.input,
          output: result.usage.output,
          reasoning: result.usage.reasoning,
          prompt: result.usage.input,
          completion: result.usage.output,
          total: result.usage.total,
          calls: 1,
          compressions: 0,
          active_subagents: 0
        },
        status: 'complete',
        persisted_turn: {
          row_ids: [userRow, answerRow],
          complete: true,
          user_row_id: userRow,
          user_row_ids: [userRow],
          final_assistant_row_id: answerRow
        }
      })
    } catch (error) {
      const work = await follow?.end(controller.signal.aborted ? 'stopped' : 'failed')

      if (controller.signal.reason === STOPPED) {
        if (partial) s.messages.push({ role: 'assistant', content: partial, row: ++rowCounter, at: Date.now() / 1000 })
        s.messages.at(-1).work = work
        s.resume = REPLAY
        event('message.complete', s.id, { text: partial, status: 'interrupted' })

        return
      }

      const { label } = brainFor(s)
      const reason = String(error?.message || error)
      const message = started ? `${label} could not answer: ${reason}` : `${label} was not started. ${reason}`

      s.messages.push({ role: 'assistant', content: message, row: ++rowCounter, at: Date.now() / 1000, work })
      const error_surface = started
        ? { layer: 'runtime', code: 'agent_failed', provider_label: label }
        : { layer: 'runtime', code: 'agent_refused', message: reason, provider_label: label, retryable: false }

      event('error', s.id, { message, error_surface })
      event('message.complete', s.id, { text: message, status: 'error', error_surface })
    } finally {
      stopEditing?.()
      activeTurns.delete(s.id)
      s.running = false
      s.lastActive = Date.now() / 1000
      changed(s)
      previewChanged(s)
    }
  }

  return {
    async close() {
      closing = true
      for (const [timer, pending] of scheduledTurns) {
        clearTimeout(timer)
        pending.s.running = false
        pending.s.messages.push({
          role: 'assistant',
          content: 'SPQR shut down before this response started.',
          row: ++rowCounter,
          at: Date.now() / 1000
        })
        pending.s.lastActive = Date.now() / 1000
        event('message.complete', pending.s.id, {
          text: 'SPQR shut down before this response started.',
          status: 'error'
        })
      }
      scheduledTurns.clear()
      persist()
      for (const { controller } of activeTurns.values()) controller.abort(new Error('SPQR engine is shutting down'))
      await Promise.allSettled([...activePromises])
    },
    'session.create': params => {
      const cwd = newChatCwd(params.cwd)
      const seeded = Array.isArray(params.messages) ? params.messages : []
      const brain = Object.hasOwn(brains, params.provider ?? '') ? params.provider : currentBrain
      const models = brains[brain].models()
      const s = addSession({
        cwd,
        brain,
        model: models.includes(params.model) ? params.model : models[0],
        access: nextAccess === 'can_edit' && !editRefusal(brains[brain], cwd) ? 'can_edit' : 'read_only',
        noUndo: nextNoUndo,
        messages: seeded
          .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
          .map(m => ({ role: m.role, content: m.content, row: ++rowCounter, at: Date.now() / 1000 })),
        resume: seeded.length ? REPLAY : null
      })

      nextAccess = 'read_only'
      nextNoUndo = null

      return { ...opened(s), info: { ...sessionInfo(s), lazy: true } }
    },

    // Without a session_id this sets the access of the next new chat, once.
    'session.access.set': params => {
      const access = accessOf(params.access)
      const s = params.session_id ? getSession(params.session_id) : null

      if (s) requireIdle(s)

      const brain = s ? brainFor(s) : brains[currentBrain]
      const refusal = access === 'can_edit' ? editRefusal(brain, s?.cwd || newChatCwd(params.cwd)) : null

      if (refusal) throw new Error(refusal)

      const noUndo = params.without_undo === true ? s?.cwd || newChatCwd(params.cwd) : null

      if (s) {
        s.access = access
        s.noUndo = noUndo
        changed(s)
      } else {
        nextAccess = access
        nextNoUndo = noUndo
      }

      return { access }
    },
    // Asked before "Can edit" is switched on: why changes in this folder could not be undone, or null.
    'session.undo.prepare': async params => {
      const s = params.session_id ? getSession(params.session_id) : null
      const cwd = s?.cwd || newChatCwd(params.cwd)

      if (editRefusal(s ? brainFor(s) : brains[currentBrain], cwd)) return { problem: null }

      return prepareUndo(cwd).then(
        () => ({ problem: null }),
        error => ({ problem: error.message })
      )
    },
    'session.access.get': params => ({
      access: params.session_id ? accessOf(getSession(params.session_id).access) : nextAccess
    }),

    'session.interrupt': async params => {
      await interrupt(getSession(params.session_id))

      return { status: 'interrupted' }
    },

    // SPQR's agents take no input mid-turn; the app queues the message for the next turn instead.
    'session.steer': params => ({ status: 'rejected', text: params.text }),
    'session.redirect': params => ({ status: 'rejected', text: params.text }),

    'session.title': params => {
      const s = getSession(params.session_id)

      if (params.title !== undefined) {
        s.title = String(params.title).trim().slice(0, 200)
        persist()
        event('session.title', s.id, { session_id: s.stored, title: s.title })
        event('sessions.changed', '')
      }

      return { title: s.title, session_key: s.stored, pending: false }
    },

    // Deletes the saved chat, its attachment copies and its agents' memory, never the project's files.
    'session.delete': async params => {
      const s = getSession(params.session_id)
      const folders = [attachmentsDir(s), agentsDir(s)]

      await interrupt(s)
      sessions.delete(s.id)
      persist()
      event('sessions.changed', '')

      if (path.basename(s.stored) === s.stored && !/^\.*$/.test(s.stored)) {
        for (const folder of folders) fs.rmSync(folder, { recursive: true, force: true })
      }

      return { deleted: true }
    },

    // Closing stops the agent. A chat with messages stays saved.
    'session.close': async params => {
      const s = getSession(params.session_id)

      await interrupt(s)
      if (!s.messages.length) sessions.delete(s.id)

      return { closed: true }
    },

    'session.rewind': params => {
      const s = getSession(params.session_id)

      requireIdle(s)

      const index = userTurnIndex(s, { row: params.target_message_id })

      if (index < 0) return { session_id: s.id, status: 'nothing', rewound_count: 0 }

      const target = s.messages[index]
      const count = s.messages.slice(index).filter(m => m.role === 'user').length

      rewindTo(s, index)
      changed(s)

      return {
        session_id: s.id,
        status: 'rewound',
        rewound_count: count,
        target_message: { id: target.row, content: target.content }
      }
    },

    'session.branch': params => branch(getSession(params.session_id), params),
    'session.branch_whole': params => branch(getSession(params.session_id), params),
    'session.branch_stored': params => branch(getSession(params.parent_session_id), params),
    'session.cwd.set': params => moveSession(getSession(params.session_id), params.cwd),
    'session.workspace.move': params => moveSession(getSession(params.session_key), params.cwd),
    'session.status': params => {
      const s = getSession(params.session_id)
      const access = accessOf(s.access) === 'can_edit' ? 'Can edit' : 'Read only'

      return { output: `Agent: ${brainFor(s).label}\nFolder: ${s.cwd}\nAccess: ${access}` }
    },
    'session.history': params => {
      const s = getSession(params.session_id)

      return { messages: s.messages.map(m => ({ ...restMessage(s, m), text: m.content })) }
    },

    'image.attach': params => {
      const s = getSession(params.session_id)

      return { attached: true, path: attach(s, storeCopy(attachmentsDir(s), params.path, pickedFile(s, params.path).real)) }
    },
    'image.attach_bytes': params => {
      const s = getSession(params.session_id)

      return { attached: true, path: attach(s, storeBase64(attachmentsDir(s), params.filename, params.content_base64)) }
    },
    'image.detach': params => {
      const s = getSession(params.session_id)

      s.attachments = (s.attachments || []).filter(file => file !== params.path)

      return { detached: true }
    },
    // A project file is referenced where it is; anything else is copied. The reference travels in
    // the message text, so nothing is pending until the message is sent.
    'file.attach': params => {
      const s = getSession(params.session_id)
      const { real, inProject } = params.data_url ? {} : pickedFile(s, params.path)
      const file = inProject
        ? real
        : params.data_url
          ? storeBase64(attachmentsDir(s), params.name, params.data_url)
          : storeCopy(attachmentsDir(s), params.name || params.path, real)

      return { attached: true, path: file, ref_text: `@file:${quoteRef(file)}`, uploaded: !inProject }
    },

    'prompt.submit': params => {
      // This app version first tries a newer form of the request (with submission_id),
      // then falls back to the plain one when the backend refuses it, as Hermes 0.22 does.
      if (params.submission_id !== undefined) {
        const error = new Error('invalid params for prompt.submit: submission_id: Extra inputs are not permitted')

        error.code = 4000
        throw error
      }

      const s = getSession(params.session_id)

      if (closing) throw new Error('SPQR engine is shutting down')
      requireIdle(s)

      let text = String(params.text || '').trim()

      if (!text) throw new Error('message text is required')

      // Edit, regenerate and restore: drop the named user turn and all after it, then send.
      if (params.confirm_truncate) {
        const index = userTurnIndex(s, {
          row: params.truncate_before_row_id,
          ordinal: params.truncate_before_user_ordinal
        })

        if (index < 0) throw new Error('That message is no longer in this chat')

        const before = s.messages[index]

        rewindTo(s, index)

        // The app sends only the words again. The same words mean the same files.
        if (text === withoutRefs(before.content)) {
          text = before.content
          s.attachments = (before.files || []).filter(file => fs.existsSync(file))
        }
      }

      const attached = s.attachments || []
      const prompt = attached.length
        ? `${text}\n\nThe user attached these files. Open them to see their content:\n${attached.join('\n')}`
        : text

      s.attachments = []

      if (!s.title) {
        s.title = text.slice(0, 60)
      }

      const userRow = ++rowCounter
      s.messages.push({ role: 'user', content: text, row: userRow, at: Date.now() / 1000, files: attached })
      s.running = true
      s.lastActive = Date.now() / 1000
      persist()
      event('sessions.changed', '')

      // Answer the request first, then start streaming events, like Hermes does.
      const timer = setTimeout(() => {
        scheduledTurns.delete(timer)
        if (closing) return
        const controller = new AbortController()
        const turn = runTurn(s, prompt, userRow, controller)
        activePromises.add(turn)
        if (s.running) activeTurns.set(s.id, { controller, done: turn })
        void turn.finally(() => activePromises.delete(turn))
      }, 20)
      scheduledTurns.set(timer, { s, text, userRow })

      return { status: 'streaming', user_row_id: userRow }
    },

    // Reopening a saved chat (sidebar click, /resume): the app names it by its stored id.
    'session.resume': params => opened(getSession(params.session_id)),
    'session.activate': params => {
      const s = getSession(params.session_id)

      return { ...opened(s), resumed: s.stored, messages: [], messages_omitted: true }
    },

    'spqr.preview': params => preview(getSession(params.session_id)),

    'session.active_list': () => ({ sessions: [...sessions.values()].map(summary) }),
    'model.options': params => modelOptions(sessions.get(params.session_id)),

    // The model picker: `<model> --provider <agent> [--session]`. Switching agent starts a
    // fresh conversation on that agent's side (each agent keeps its own history).
    'config.set': params => {
      if (params.key !== 'model') {
        return { value: params.value }
      }

      const [model, ...flags] = String(params.value || '')
        .trim()
        .split(/\s+/)
      const i = flags.indexOf('--provider')
      const id = i >= 0 ? flags[i + 1] : null

      if (!id || !brains[id]) {
        throw new Error(`No agent named ${id || model} is available as the Brain`)
      }

      const s = sessions.get(params.session_id)

      if (s && s.running) {
        throw new Error(`${brainFor(s).label} is still answering; pick again when it's done`)
      }

      currentBrain = id

      if (s) {
        if (s.brain !== id) {
          s.resume = null
        }

        s.brain = id
        if (accessOf(s.access) === 'can_edit' && editRefusal(brains[id], s.cwd)) s.access = 'read_only'
        s.model = brains[id].models().includes(model) ? model : brains[id].models()[0]
        persist()
        event('session.info', s.id, sessionInfo(s))
      }

      return { value: `${model} --provider ${id}` }
    },
    'subagent.list': () => ({ subagents: [], delegations: [] }),
    'process.list': () => ({ processes: [] }),
    'session.control.read': () => ({
      control: { goal: null, loop: null, heartbeat: null, revision: '', updated_at: 0 }
    }),
    'approval.pending': () => ({ approvals: [] }),
    'process.stop': () => ({ killed: 0 }),
    'commands.catalog': () => ({ pairs: COMMANDS }),
    'complete.slash': params => ({
      items: COMMANDS.filter(([name]) => name.startsWith(String(params.text || '').toLowerCase())).map(
        ([name, meta]) => ({ text: name, display: name, meta, kind: 'command' })
      ),
      replace_from: 1
    }),
    'complete.path': () => ({ items: [] }),
    'projects.list': () => ({ projects: [], active_id: null }),
    'gateway.ping': () => ({ ok: true }),
    'wake.start': () => ({ listening: false, available: false })
  }
}

// Transcript reads the chat screen makes over REST (GET /api/sessions/<stored id>/...).
export function sessionRest(pathname) {
  const m = pathname.match(/^\/api\/sessions\/([^/]+)\/(messages|timeline)$/)

  if (!m) {
    return undefined
  }

  const s = [...sessions.values()].find(x => x.stored === m[1])

  if (!s) {
    return null
  }

  const page = n => ({ limit: 500, after_row_id: 0, returned: n, total: n, has_more: false, next_cursor: null })

  if (m[2] === 'timeline') {
    const entries = s.messages
      .filter(x => x.role === 'user')
      .map(x => ({ row_id: x.row, preview: x.content.slice(0, 120), timestamp: x.at }))

    return { session_id: s.stored, profile: 'default', entries, pagination: page(entries.length) }
  }

  const messages = s.messages.map(x => restMessage(s, x))

  return { session_id: s.stored, profile: 'default', messages, pagination: page(messages.length) }
}

function restMessage(s, x) {
  return {
    id: x.row,
    row_id: x.row,
    session_id: s.stored,
    role: x.role,
    content: x.content,
    tool_call_id: null,
    tool_calls: null,
    tool_name: null,
    timestamp: x.at,
    token_count: null,
    finish_reason: x.role === 'assistant' ? 'stop' : null,
    reasoning: null
  }
}

// Saved chats as sidebar session rows, newest first.
export function listSessions(limit = 50) {
  return [...sessions.values()]
    .filter(s => s.messages.length > 0)
    .sort((a, b) => b.lastActive - a.lastActive)
    .slice(0, limit)
    .map(s => ({
      id: s.stored,
      title: s.title || null,
      preview: s.messages.at(-1)?.content.slice(0, 120) ?? null,
      source: 'desktop',
      model: s.model,
      cwd: s.cwd,
      git_branch: null,
      started_at: s.started,
      last_active: s.lastActive,
      ended_at: null,
      is_active: s.running,
      message_count: s.messages.length,
      tool_call_count: 0,
      input_tokens: 0,
      output_tokens: 0,
      profile: 'default',
      is_default_profile: true
    }))
}
