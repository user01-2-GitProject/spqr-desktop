// Saved chats survive an engine restart.  Run: node --test spqr-engine/
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { loadSessions, MAX_SAVED_SESSIONS, saveSessions, STORE_VERSION } from './store.mjs'

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-store-')), 'sessions.json')

const chat = (n, extra = {}) => ({
  id: `live${n}`,
  stored: `20261023_000000_${String(n).padStart(6, '0')}`,
  cwd: '/tmp',
  brain: 'opencode',
  model: 'm',
  title: `chat ${n}`,
  messages: [
    { role: 'user', content: `hi ${n}`, row: n * 2 - 1, at: n },
    { role: 'assistant', content: `hello ${n}`, row: n * 2, at: n }
  ],
  resume: null,
  running: true,
  started: n,
  lastActive: n,
  ...extra
})

test('missing file loads as no chats', () => {
  assert.deepEqual(loadSessions(tmpFile()), [])
})

test('save then load keeps the conversation, drops runtime state', () => {
  const file = tmpFile()

  saveSessions(file, [chat(1)])
  const [s] = loadSessions(file)

  assert.equal(s.stored, chat(1).stored)
  assert.equal(s.title, 'chat 1')
  assert.deepEqual(s.messages.map(m => m.content), ['hi 1', 'hello 1'])
  assert.equal(s.running, undefined)
  assert.equal(s.id, undefined)
})

test('empty chats are not saved; newest first; capped', () => {
  const file = tmpFile()
  const many = Array.from({ length: MAX_SAVED_SESSIONS + 5 }, (_, i) => chat(i + 1))

  saveSessions(file, [...many, chat(999, { messages: [] })])
  const loaded = loadSessions(file)

  assert.equal(loaded.length, MAX_SAVED_SESSIONS)
  assert.equal(loaded[0].title, `chat ${MAX_SAVED_SESSIONS + 5}`)
  assert.ok(!loaded.some(s => s.title === 'chat 999'))
})

test('corrupt file loads as no chats and is set aside', () => {
  const file = tmpFile()

  fs.writeFileSync(file, '{not json')
  assert.deepEqual(loadSessions(file), [])
  assert.ok(!fs.existsSync(file))
  assert.ok(fs.readdirSync(path.dirname(file)).some(f => f.startsWith('sessions.json.corrupt-')))
})

test('wrong version or bad rows are ignored', () => {
  const file = tmpFile()

  fs.writeFileSync(file, JSON.stringify({ version: STORE_VERSION + 1, sessions: [chat(1)] }))
  assert.deepEqual(loadSessions(file), [])

  fs.writeFileSync(file, JSON.stringify({
    version: STORE_VERSION,
    sessions: [{ stored: 5 }, null, { ...chat(2), messages: [{ role: 'system', content: 'x' }, { role: 'user', content: 'ok' }] }]
  }))
  const loaded = loadSessions(file)

  assert.equal(loaded.length, 1)
  assert.deepEqual(loaded[0].messages.map(m => m.content), ['ok'])
})

test('the engine reloads saved chats and reopens them by stored id', async () => {
  const file = tmpFile()

  saveSessions(file, [chat(1), chat(2)])

  const { chatRpc, initSessions, listSessions, sessionRest } = await import('./chat.mjs')

  initSessions(file)
  const list = listSessions()

  assert.deepEqual(list.map(s => s.id), [chat(2).stored, chat(1).stored])
  assert.equal(list[0].message_count, 2)

  const rpc = chatRpc({ broadcast: () => {}, defaultCwd: '/tmp' })
  const resumed = rpc['session.resume']({ session_id: chat(1).stored })

  assert.equal(resumed.stored_session_id, chat(1).stored)
  assert.deepEqual(resumed.messages.map(m => m.content), ['hi 1', 'hello 1'])
  assert.equal(sessionRest(`/api/sessions/${chat(1).stored}/messages`).messages.length, 2)
  assert.throws(() => rpc['session.resume']({ session_id: 'nope' }), /unknown session/)
})

test('loadSessions preserves can_edit access and defaults missing/unknown to read_only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-store-'))
  const file = path.join(dir, 'sessions.json')
  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    sessions: [
      {
        stored: 'sess_keep',
        title: 'Old',
        cwd: '/tmp',
        brain: 'codex',
        model: null,
        messages: [{ role: 'user', content: 'hi', row: 0, at: 1 }],
        resume: null,
        started: 1,
        lastActive: 2,
        access: 'can_edit'
      },
      {
        stored: 'sess_default',
        title: 'Old2',
        cwd: '/tmp',
        brain: 'codex',
        model: null,
        messages: [{ role: 'user', content: 'yo', row: 0, at: 1 }],
        resume: null,
        started: 1,
        lastActive: 1,
        access: 'weird'
      },
      {
        stored: 'sess_missing',
        title: 'Old3',
        cwd: '/tmp',
        brain: 'codex',
        model: null,
        messages: [{ role: 'user', content: 'hey', row: 0, at: 1 }],
        resume: null,
        started: 1,
        lastActive: 0
      }
    ]
  }))

  const sessions = loadSessions(file)
  assert.deepEqual(sessions.map(s => [s.stored, s.access]), [
    ['sess_keep', 'can_edit'],
    ['sess_default', 'read_only'],
    ['sess_missing', 'read_only']
  ])

  saveSessions(file, sessions)
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(saved.sessions.map(s => [s.stored, s.access]), [
    ['sess_keep', 'can_edit'],
    ['sess_default', 'read_only'],
    ['sess_missing', 'read_only']
  ])
})
