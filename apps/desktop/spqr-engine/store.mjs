// Saved chats for the SPQR engine: one JSON file in the engine home, so chats survive an
// app restart. Writes go through a temp file and a rename, so a crash mid-write leaves the
// previous copy intact. A file that can't be read is set aside, never fatal.

import fs from 'node:fs'
import path from 'node:path'

import { cleanWork } from './shown.mjs'

export const STORE_VERSION = 1
export const MAX_SAVED_SESSIONS = 50

// The fields worth keeping. Runtime-only state (running, the live id) is rebuilt on load.
const KEPT = ['stored', 'cwd', 'brain', 'model', 'title', 'messages', 'resume', 'started', 'lastActive', 'access', 'noUndo']

function valid(s) {
  return s && typeof s === 'object' && typeof s.stored === 'string' && s.stored && Array.isArray(s.messages)
}

function cleanMessage(m) {
  if (!m || typeof m !== 'object' || (m.role !== 'user' && m.role !== 'assistant')) {
    return null
  }

  const out = {
    role: m.role,
    content: typeof m.content === 'string' ? m.content : String(m.content ?? ''),
    row: Number.isFinite(m.row) ? m.row : 0,
    at: Number.isFinite(m.at) ? m.at : 0
  }
  if (typeof m.access === 'string') out.access = m.access
  if (Array.isArray(m.files)) out.files = m.files.filter(f => typeof f === 'string')

  const work = cleanWork(m.work)

  if (work) out.work = work
  return out
}

/** The saved chats, newest first. Missing file: []. Unreadable file: moved aside, []. */
function cleanAccess(value) {
  return value === 'can_edit' ? 'can_edit' : 'read_only'
}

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
      .map(s => ({
        ...s,
        access: cleanAccess(s.access),
        messages: s.messages.map(cleanMessage).filter(Boolean)
      }))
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
    .map(s => {
      const out = Object.fromEntries(KEPT.map(k => [k, s[k] ?? null]))
      out.access = cleanAccess(s.access)
      return out
    })

  const tmp = `${file}.tmp-${process.pid}`

  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(tmp, JSON.stringify({ version: STORE_VERSION, sessions: kept }), { mode: 0o600 })
  fs.renameSync(tmp, file)
}
