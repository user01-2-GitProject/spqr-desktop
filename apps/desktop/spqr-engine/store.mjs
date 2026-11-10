// Saved chats for the SPQR engine: one JSON file in the engine home, so chats survive an
// app restart. Writes go through a temp file and a rename, so a crash mid-write leaves the
// previous copy intact. A file that can't be read is set aside, never fatal.

import fs from 'node:fs'
import path from 'node:path'

export const STORE_VERSION = 1
export const MAX_SAVED_SESSIONS = 50

// The fields worth keeping. Runtime-only state (running, the live id) is rebuilt on load.
const KEPT = [
  'stored', 'cwd', 'brain', 'model', 'title', 'messages', 'resume', 'started', 'lastActive',
  'kind', 'participants', 'participantState'
]

function valid(s) {
  return s && typeof s === 'object' && typeof s.stored === 'string' && s.stored && Array.isArray(s.messages)
}

/**
 * Group metadata is repaired rather than rejected.
 *
 * A transcript is the irreplaceable part of a saved chat; the participant list
 * is not. So malformed metadata is discarded down to a safe shape and the
 * conversation is kept, instead of the whole session vanishing because one
 * field was wrong.
 */
function normalizeKind(kind) {
  return kind === 'group' ? 'group' : 'individual'
}

function normalizeParticipants(value) {
  if (!Array.isArray(value)) {return []}
  const seen = new Set()

  return value.filter(id => {
    if (typeof id !== 'string' || !id || seen.has(id)) {return false}
    seen.add(id)

    return true
  })
}

/** Per-participant provider state, keyed by participant id. Unknown ids are dropped. */
function normalizeParticipantState(value, participants) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {return {}}
  const members = new Set(participants)
  const out = {}

  for (const [id, state] of Object.entries(value)) {
    if (!members.has(id) || !state || typeof state !== 'object' || Array.isArray(state)) {continue}
    out[id] = {
      model: typeof state.model === 'string' ? state.model : null,
      resume: typeof state.resume === 'string' ? state.resume : null
    }
  }

  return out
}

/** A saved row in its canonical shape. Chats written before group support read as individual. */
function normalizeSession(s) {
  const kind = normalizeKind(s.kind)
  const participants = kind === 'group' ? normalizeParticipants(s.participants) : []

  return {
    ...s,
    kind,
    participants,
    participantState: kind === 'group' ? normalizeParticipantState(s.participantState, participants) : {}
  }
}

function cleanMessage(m) {
  if (!m || typeof m !== 'object' || (m.role !== 'user' && m.role !== 'assistant')) {
    return null
  }

  return {
    role: m.role,
    content: typeof m.content === 'string' ? m.content : String(m.content ?? ''),
    row: Number.isFinite(m.row) ? m.row : 0,
    at: Number.isFinite(m.at) ? m.at : 0
  }
}

/** The saved chats, newest first. Missing file: []. Unreadable file: moved aside, []. */
export function loadSessions(file) {
  let raw

  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return []
  }

  try {
    const data = JSON.parse(raw)

    if (!data || data.version !== STORE_VERSION || !Array.isArray(data.sessions)) {
      throw new Error('unknown format')
    }

    return data.sessions
      .filter(valid)
      .map(s => normalizeSession({ ...s, messages: s.messages.map(cleanMessage).filter(Boolean) }))
      .slice(0, MAX_SAVED_SESSIONS)
  } catch {
    try {
      fs.renameSync(file, `${file}.corrupt-${Date.now()}`)
    } catch {
      // nothing more to do; the next save replaces it
    }

    return []
  }
}

/** Save the chats that have at least one message, newest first, capped. */
export function saveSessions(file, sessions) {
  const kept = [...sessions]
    .filter(s => valid(s) && s.messages.length > 0)
    .sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0))
    .slice(0, MAX_SAVED_SESSIONS)
    .map(normalizeSession)
    .map(s => Object.fromEntries(KEPT.map(k => [k, s[k] ?? null])))

  const tmp = `${file}.tmp-${process.pid}`

  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(tmp, JSON.stringify({ version: STORE_VERSION, sessions: kept }), { mode: 0o600 })
  fs.renameSync(tmp, file)
}
