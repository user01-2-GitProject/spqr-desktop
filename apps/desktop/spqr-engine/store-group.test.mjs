// Group chat persistence: session kind, participants and per-participant provider state.
// Run: node --test spqr-engine/
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { loadSessions, saveSessions, STORE_VERSION } from './store.mjs'

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-group-')), 'sessions.json')

const base = (extra = {}) => ({
  stored: '20261110_000000_000001',
  cwd: '/tmp',
  brain: 'opencode',
  model: 'm',
  title: 'chat',
  messages: [{ role: 'user', content: 'hi', row: 1, at: 1 }],
  resume: null,
  started: 1,
  lastActive: 1,
  ...extra
})

const roundTrip = session => {
  const file = tmpFile()

  saveSessions(file, [session])

  return loadSessions(file)[0]
}

const writeRaw = sessions => {
  const file = tmpFile()

  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ version: STORE_VERSION, sessions }))

  return file
}

test('a chat saved before group support loads as an individual chat', () => {
  const file = writeRaw([base()])
  const [loaded] = loadSessions(file)

  assert.equal(loaded.kind, 'individual')
  assert.equal(loaded.brain, 'opencode')
  assert.deepEqual(loaded.participants, [])
})

test('an explicit individual chat keeps its own provider fields untouched', () => {
  const loaded = roundTrip(base({ kind: 'individual', brain: 'omp', model: 'big', resume: 'r-1' }))

  assert.equal(loaded.kind, 'individual')
  assert.equal(loaded.brain, 'omp')
  assert.equal(loaded.model, 'big')
  assert.equal(loaded.resume, 'r-1')
})

test('a group chat round-trips its participants and their separate provider state', () => {
  const loaded = roundTrip(base({
    kind: 'group',
    participants: ['opencode', 'omp'],
    participantState: {
      opencode: { model: 'oc-model', resume: 'oc-resume' },
      omp: { model: 'omp-model', resume: null }
    }
  }))

  assert.equal(loaded.kind, 'group')
  assert.deepEqual(loaded.participants, ['opencode', 'omp'])
  assert.equal(loaded.participantState.opencode.resume, 'oc-resume')
  assert.equal(loaded.participantState.omp.resume, null)
  assert.equal(loaded.participantState.opencode.model, 'oc-model')
})

test('participant order is preserved, because a round runs in that order', () => {
  const loaded = roundTrip(base({ kind: 'group', participants: ['omp', 'opencode'] }))

  assert.deepEqual(loaded.participants, ['omp', 'opencode'])
})

test('an unknown kind falls back to individual rather than dropping the chat', () => {
  const file = writeRaw([base({ kind: 'sideways' })])
  const [loaded] = loadSessions(file)

  assert.ok(loaded, 'the transcript must survive bad metadata')
  assert.equal(loaded.kind, 'individual')
})

test('malformed participant state is discarded without losing the transcript', () => {
  for (const broken of [42, 'nope', [], { opencode: 7 }, { opencode: { resume: 9 } }, null]) {
    const file = writeRaw([base({ kind: 'group', participants: ['opencode'], participantState: broken })])
    const [loaded] = loadSessions(file)

    assert.ok(loaded, `transcript must survive participantState=${JSON.stringify(broken)}`)
    assert.equal(loaded.messages.length, 1)
    assert.equal(typeof loaded.participantState, 'object')
  }
})

test('malformed participants are discarded without losing the transcript', () => {
  for (const broken of [42, 'opencode', [''], [null], [{ brain: 'omp' }]]) {
    const file = writeRaw([base({ kind: 'group', participants: broken })])
    const [loaded] = loadSessions(file)

    assert.ok(loaded, `transcript must survive participants=${JSON.stringify(broken)}`)
    assert.ok(Array.isArray(loaded.participants))
  }
})

test('duplicate participants collapse, so a round cannot ask one brain twice', () => {
  const loaded = roundTrip(base({ kind: 'group', participants: ['omp', 'opencode', 'omp'] }))

  assert.deepEqual(loaded.participants, ['omp', 'opencode'])
})

test('provider state for a participant that is no longer a member is dropped', () => {
  const loaded = roundTrip(base({
    kind: 'group',
    participants: ['opencode'],
    participantState: { opencode: { model: 'a', resume: 'x' }, ghost: { model: 'b', resume: 'y' } }
  }))

  assert.deepEqual(Object.keys(loaded.participantState), ['opencode'])
})

test('an individual chat is not given group fields on save', () => {
  const loaded = roundTrip(base({ kind: 'individual' }))

  assert.deepEqual(loaded.participants, [])
  assert.deepEqual(loaded.participantState, {})
})

test('runtime-only state is still dropped for group chats', () => {
  const loaded = roundTrip(base({ kind: 'group', participants: ['omp'], running: true, id: 'live-1' }))

  assert.equal(loaded.running, undefined)
  assert.equal(loaded.id, undefined)
})
