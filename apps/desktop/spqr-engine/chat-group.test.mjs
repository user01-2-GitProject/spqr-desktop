// session.create accepts group metadata, and refuses metadata it cannot honour.
// Run: node --test spqr-engine/
import assert from 'node:assert/strict'
import test from 'node:test'

import { chatRpc } from './chat.mjs'

const rpc = chatRpc({ broadcast: () => {}, defaultCwd: '/tmp' })
const create = params => rpc['session.create'](params ?? {})
// listSessions only reports chats that already have messages, so a freshly
// created one is invisible there. active_list reports every live session.
const liveCount = () => rpc['session.active_list']().sessions.length

const rejects = params => {
  assert.throws(() => create(params), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.code, 4000, 'invalid params must use the existing 4000 code')

    return true
  })
}

test('a chat created with no kind is individual, as before', () => {
  const result = create({ cwd: '/tmp' })

  assert.ok(result.session_id)
  assert.equal(result.message_count, 0)
  assert.deepEqual(result.messages, [])
  assert.ok(result.info)
  assert.equal(result.info.kind, 'individual')
  assert.deepEqual(result.info.participants, [])
})

test('a group chat keeps its participants, in the order a round will use', () => {
  const result = create({ cwd: '/tmp', kind: 'group', participants: ['omp', 'opencode'] })

  assert.equal(result.info.kind, 'group')
  assert.deepEqual(result.info.participants, ['omp', 'opencode'])
})

test('a group chat starts each participant with its own provider state', () => {
  const result = create({ cwd: '/tmp', kind: 'group', participants: ['opencode', 'omp'] })
  const state = result.info.participant_state

  assert.deepEqual(Object.keys(state), ['opencode', 'omp'])

  for (const id of ['opencode', 'omp']) {
    assert.equal(state[id].resume, null, 'a new group has no provider history yet')
    assert.equal(typeof state[id].model, 'string')
    assert.ok(state[id].model.length > 0)
  }
})

test('the group response is the same shape the chat client already handles', () => {
  const individual = create({ cwd: '/tmp' })
  const group = create({ cwd: '/tmp', kind: 'group', participants: ['opencode'] })

  assert.deepEqual(Object.keys(group).sort(), Object.keys(individual).sort())
})

test('a group needs at least one participant', () => {
  rejects({ cwd: '/tmp', kind: 'group' })
  rejects({ cwd: '/tmp', kind: 'group', participants: [] })
})

test('participants must be a list of brain ids', () => {
  rejects({ cwd: '/tmp', kind: 'group', participants: 'opencode' })
  rejects({ cwd: '/tmp', kind: 'group', participants: [''] })
  rejects({ cwd: '/tmp', kind: 'group', participants: [null] })
  rejects({ cwd: '/tmp', kind: 'group', participants: [{ brain: 'omp' }] })
})

test('a participant must be a brain this engine actually has', () => {
  rejects({ cwd: '/tmp', kind: 'group', participants: ['opencode', 'nonesuch'] })
})

test('a participant cannot be listed twice', () => {
  rejects({ cwd: '/tmp', kind: 'group', participants: ['omp', 'omp'] })
})

test('an unknown kind is refused rather than quietly treated as individual', () => {
  rejects({ cwd: '/tmp', kind: 'sideways' })
})

test('invalid metadata is refused before anything is stored', () => {
  const before = liveCount()

  rejects({ cwd: '/tmp', kind: 'group', participants: ['nonesuch'] })
  rejects({ cwd: '/tmp', kind: 'group', participants: [] })
  rejects({ cwd: '/tmp', kind: 'sideways' })

  assert.equal(liveCount(), before, 'a rejected create must not leave a session behind')
})

test('participants are only meaningful for a group', () => {
  rejects({ cwd: '/tmp', kind: 'individual', participants: ['omp'] })
})

test('reopening a group chat reports the same metadata', () => {
  const created = create({ cwd: '/tmp', kind: 'group', participants: ['opencode', 'omp'] })
  const reopened = rpc['session.resume']({ session_id: created.session_id })

  assert.equal(reopened.info.kind, 'group')
  assert.deepEqual(reopened.info.participants, ['opencode', 'omp'])
  assert.deepEqual(Object.keys(reopened.info.participant_state), ['opencode', 'omp'])
})

test('reopening an individual chat still reports no participants', () => {
  const created = create({ cwd: '/tmp' })
  const reopened = rpc['session.resume']({ session_id: created.session_id })

  assert.equal(reopened.info.kind, 'individual')
  assert.deepEqual(reopened.info.participants, [])
})
