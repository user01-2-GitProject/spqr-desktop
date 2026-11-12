// SPQR chat sessions use the compatible session RPC contract (session.create,
// prompt.submit, then message.* events) and route each turn to the selected agent.

import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'

import { makeBrain, SPECS } from './brains/cli.mjs'
import * as opencode from './brains/opencode.mjs'
import { loadSessions, saveSessions } from './store.mjs'

// Every agent that can be the Brain. The chat's model picker lists them; picking one
// switches who answers that chat, and new chats start with the last one picked.
const BRAINS = { opencode, ...Object.fromEntries(Object.keys(SPECS).map(id => [id, makeBrain(id)])) }

let currentBrain = BRAINS[process.env.SPQR_BRAIN] ? process.env.SPQR_BRAIN : 'opencode'
const brainOf = s => BRAINS[s?.brain] || BRAINS[currentBrain]

const sessions = new Map()
let rowCounter = 0
let storeFile = null

// Load saved chats from `file` and keep saving there. Without a call, chats live in memory only.
export function initSessions(file) {
  storeFile = file

  for (const saved of loadSessions(file)) {
    const id = randomBytes(4).toString('hex')

    sessions.set(id, { ...saved, id, running: false, title: saved.title || '' })

    for (const m of saved.messages) {
      rowCounter = Math.max(rowCounter, m.row)
    }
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

function gitBranch(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf8',
      timeout: 2000,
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

/** Invalid request params, using the code the chat client already understands. */
function invalidParams(message) {
  const error = new Error(`invalid params for session.create: ${message}`)

  error.code = 4000

  return error
}

/**
 * Validates group metadata and returns the fields to store.
 *
 * Refused before anything is persisted: a half-created group whose members do
 * not exist would fail later, during a turn, where the user cannot act on it.
 */
function groupFields(params, brains) {
  const kind = params.kind ?? 'individual'

  if (kind !== 'individual' && kind !== 'group') {
    throw invalidParams(`kind must be "individual" or "group", got ${JSON.stringify(params.kind)}`)
  }

  if (kind === 'individual') {
    if (params.participants !== undefined && params.participants !== null) {
      throw invalidParams('participants is only meaningful for a group chat')
    }

    return { kind, participants: [], participantState: {} }
  }

  const participants = params.participants

  if (!Array.isArray(participants) || participants.length === 0) {
    throw invalidParams('a group chat needs a non-empty participants list')
  }

  const seen = new Set()

  for (const id of participants) {
    if (typeof id !== 'string' || !id) {
      throw invalidParams(`each participant must be a brain id, got ${JSON.stringify(id)}`)
    }

    if (!brains[id]) {
      throw invalidParams(`unknown participant brain: ${id}`)
    }

    if (seen.has(id)) {
      throw invalidParams(`participant listed twice: ${id}`)
    }

    seen.add(id)
  }

  const participantState = Object.fromEntries(participants.map(id => [
    id,
    { model: brains[id].models()[0] ?? null, resume: null }
  ]))

  return { kind, participants: [...participants], participantState }
}

function sessionInfo(s) {
  return {
    kind: s.kind === 'group' ? 'group' : 'individual',
    participants: Array.isArray(s.participants) ? s.participants : [],
    participant_state: s.participantState && typeof s.participantState === 'object' ? s.participantState : {},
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
    cwd: s.cwd,
    branch: gitBranch(s.cwd),
    project: null,
    profile_name: 'default'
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
    status: s.running ? 'running' : 'idle',
    title: s.title
  }
}

export function modelOptions(session) {
  const active = brainOf(session)

  return {
    providers: Object.values(BRAINS).map(b => ({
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

export function chatRpc({ broadcast, defaultCwd, childEnv = process.env, brains = BRAINS }) {
  let seq = 0
  const activeTurns = new Map()
  const activePromises = new Set()
  const scheduledTurns = new Map()
  let closing = false
  const brainFor = s => brains[s?.brain] || brains[currentBrain]
  const event = (type, sessionId, payload = {}) =>
    broadcast({ jsonrpc: '2.0', method: 'event', params: { type, session_id: sessionId, payload, seq: ++seq } })

  /** How a participant is named in a saved round. Kept simple so it stays readable as plain text. */
  function participantHeading(id) {
    return `**${id}**`
  }

  /**
   * What one participant is asked.
   *
   * Everyone answers the same user turn, but a participant that goes later is
   * also shown what has already been said this round, so a round reads as one
   * conversation rather than several people talking past each other.
   */
  function groupPrompt(text, answers) {
    if (!answers.length) {return text}

    const said = answers
      .map(answer => `${participantHeading(answer.id)}\n${answer.text}`)
      .join('\n\n')

    return `${text}\n\n--- already said in this round ---\n${said}`
  }

  function formatRound(answers) {
    return answers
      .map(answer => `${participantHeading(answer.id)}\n${answer.text}`)
      .join('\n\n')
  }

  /**
   * One round over the group's participants, in order.
   *
   * Sequential on purpose: each participant is shown the answers already given,
   * which cannot work if they run at once. A participant that fails is recorded
   * as a failure and the round continues, because discarding answers that did
   * succeed would waste real provider calls the user already paid for.
   */
  async function runGroupTurn(s, text, userRow) {
    const controller = new AbortController()

    activeTurns.set(s.id, controller)
    s.running = true
    s.lastActive = Date.now() / 1000
    event('message.start', s.id)

    const answers = []

    try {
      for (const id of s.participants) {
        if (controller.signal.aborted) {break}

        const brain = brains[id]

        if (!brain) {
          answers.push({ id, ok: false, text: `${id} is not available in this engine` })
          continue
        }

        const state = s.participantState?.[id] ?? { model: brain.models()[0] ?? null, resume: null }

        event('message.delta', s.id, { text: `\n${participantHeading(id)}\n` })

        try {
          const result = await brain.run({
            text: groupPrompt(text, answers),
            cwd: s.cwd,
            model: state.model,
            resume: state.resume,
            signal: controller.signal,
            env: childEnv,
            onText: piece => event('message.delta', s.id, { text: piece })
          })

          s.participantState = {
            ...s.participantState,
            [id]: { model: state.model, resume: result.resume ?? null }
          }
          answers.push({ id, ok: true, text: result.text })
        } catch (error) {
          answers.push({ id, ok: false, text: `${brain.label || id} could not answer: ${error?.message || error}` })
        }
      }

      const content = answers.length ? formatRound(answers) : 'No participant answered.'
      const answerRow = ++rowCounter

      s.messages.push({ role: 'assistant', content, row: answerRow, at: Date.now() / 1000 })

      if (answers.some(answer => !answer.ok)) {
        event('error', s.id, { message: answers.filter(a => !a.ok).map(a => a.text).join('; ') })
      }

      event('message.complete', s.id, {
        text: content,
        usage: {
          model: s.model,
          input: 0,
          output: 0,
          reasoning: 0,
          prompt: 0,
          completion: 0,
          total: 0,
          calls: answers.length,
          compressions: 0,
          active_subagents: 0
        },
        status: answers.every(answer => answer.ok) ? 'complete' : 'error',
        persisted_turn: {
          row_ids: [userRow, answerRow],
          complete: true,
          user_row_id: userRow,
          user_row_ids: [userRow],
          final_assistant_row_id: answerRow
        }
      })
    } finally {
      activeTurns.delete(s.id)
      s.running = false
      s.lastActive = Date.now() / 1000
      persist()
      event('sessions.changed', '')
    }
  }

  async function runTurn(s, text, userRow) {
    const controller = new AbortController()
    activeTurns.set(s.id, controller)
    s.running = true
    s.lastActive = Date.now() / 1000
    event('message.start', s.id)

    const brain = brainFor(s)

    try {
      const result = await brain.run({
        text,
        cwd: s.cwd,
        model: s.model,
        resume: s.resume,
        signal: controller.signal,
        env: childEnv,
        onText: piece => event('message.delta', s.id, { text: piece })
      })

      s.resume = result.resume
      const answerRow = ++rowCounter

      s.messages.push({ role: 'assistant', content: result.text, row: answerRow, at: Date.now() / 1000 })
      event('message.complete', s.id, {
        text: result.text,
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
      const message = `${brainFor(s).label} could not answer: ${error?.message || error}`

      s.messages.push({ role: 'assistant', content: message, row: ++rowCounter, at: Date.now() / 1000 })
      event('error', s.id, { message })
      event('message.complete', s.id, { text: message, status: 'error' })
    } finally {
      activeTurns.delete(s.id)
      s.running = false
      s.lastActive = Date.now() / 1000
      persist()
      event('session.info', s.id, sessionInfo(s))
      event('sessions.changed', '')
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
      for (const controller of activeTurns.values()) controller.abort(new Error('SPQR engine is shutting down'))
      await Promise.allSettled([...activePromises])
    },
    'session.create': params => {
      // Validate first: a rejected create must leave no session behind.
      const group = groupFields(params, brains)
      // The configured brain may not exist in this engine (an unset build, a
      // stale SPQR_BRAIN). Falling back beats crashing session creation.
      const startingBrain = brains[currentBrain] ? currentBrain : Object.keys(brains)[0]

      if (!startingBrain) {
        throw invalidParams('this engine has no brains available')
      }

      const id = randomBytes(4).toString('hex')
      const s = {
        id,
        stored: storedId(),
        cwd: params.cwd || defaultCwd,
        brain: startingBrain,
        model: brains[startingBrain].models()[0],
        title: '',
        messages: [],
        resume: null,
        running: false,
        started: Date.now() / 1000,
        lastActive: Date.now() / 1000,
        ...group
      }

      sessions.set(id, s)

      return {
        session_id: id,
        stored_session_id: s.stored,
        message_count: 0,
        messages: [],
        info: { ...sessionInfo(s), lazy: true, desktop_contract: 8 }
      }
    },

    'prompt.submit': params => {
      // This app version first tries a newer form of the request (with submission_id),
      // then falls back to the plain one when the backend refuses it, as Hermes 0.22 does.
      if (params.submission_id !== undefined) {
        const error = new Error('invalid params for prompt.submit: submission_id: Extra inputs are not permitted')

        error.code = 4000
        throw error
      }

      const s = sessions.get(params.session_id)

      if (!s) {
        throw new Error('unknown session')
      }

      if (closing) throw new Error('SPQR engine is shutting down')
      if (s.running) {
        throw new Error(`${brainFor(s).label} is still answering the previous message`)
      }

      const text = String(params.text || '').trim()

      if (!text) throw new Error('message text is required')

      if (!s.title) {
        s.title = text.slice(0, 60)
      }

      const userRow = ++rowCounter
      s.messages.push({ role: 'user', content: text, row: userRow, at: Date.now() / 1000 })
      s.running = true
      s.lastActive = Date.now() / 1000
      persist()
      event('sessions.changed', '')

      // Answer the request first, then start streaming events, like Hermes does.
      const timer = setTimeout(() => {
        scheduledTurns.delete(timer)
        if (closing) return
        const turn = s.kind === 'group' ? runGroupTurn(s, text, userRow) : runTurn(s, text, userRow)
        activePromises.add(turn)
        void turn.finally(() => activePromises.delete(turn))
      }, 20)
      scheduledTurns.set(timer, { s, text, userRow })

      return { status: 'streaming', user_row_id: userRow }
    },

    // Reopening a saved chat (sidebar click, /resume): the app names it by its stored id.
    'session.resume': params => {
      const s = findSession(params.session_id)

      if (!s) {
        throw new Error('unknown session')
      }

      return {
        session_id: s.id,
        stored_session_id: s.stored,
        message_count: s.messages.length,
        messages: s.messages.map(x => restMessage(s, x)),
        info: sessionInfo(s)
      }
    },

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
    'commands.catalog': () => ({ pairs: [] }),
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
