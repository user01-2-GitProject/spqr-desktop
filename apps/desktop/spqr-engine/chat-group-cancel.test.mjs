// Cancelling a group round stops every participant and keeps what was answered.
// Run: node --test spqr-engine/
import assert from 'node:assert/strict'
import test from 'node:test'

import { chatRpc } from './chat.mjs'

const usage = { input: 0, output: 0, reasoning: 0, total: 0 }

function slowBrain(id, ms = 10_000) {
  const calls = []

  return {
    id,
    label: id,
    calls,
    models: () => [`${id}-model`],
    run: ({ text, signal }) => new Promise((resolve, reject) => {
      calls.push({ text })
      const timer = setTimeout(() => resolve({ text: `${id} finished`, resume: `${id}-r`, usage }), ms)

      signal?.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(new Error('aborted'))
      })
    })
  }
}

function fastBrain(id) {
  const calls = []

  return {
    id,
    label: id,
    calls,
    models: () => [`${id}-model`],
    run: async ({ text }) => {
      calls.push({ text })

      return { text: `${id} answered`, resume: `${id}-r`, usage }
    }
  }
}

function harness(brains) {
  const events = []

  return {
    events,
    rpc: chatRpc({ broadcast: (type, payload) => events.push({ type, payload }), defaultCwd: '/tmp', childEnv: {}, brains })
  }
}

const tick = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms))

test('shutting down cancels a group round in flight', async () => {
  const first = fastBrain('opencode')
  const second = slowBrain('omp')
  const { rpc } = harness({ opencode: first, omp: second })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode', 'omp'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'go' })
  await tick(80)

  assert.equal(second.calls.length, 1, 'the slow participant should have started')

  await rpc.close()

  const view = rpc['session.resume']({ session_id: created.session_id })

  assert.equal(view.info.kind, 'group')
  assert.ok(view.messages.some(m => m.role === 'assistant'), 'a cancelled round still records what happened')
})

test('a cancelled round keeps the answers that already succeeded', async () => {
  const { rpc } = harness({ opencode: fastBrain('opencode'), omp: slowBrain('omp') })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode', 'omp'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'go' })
  await tick(80)
  await rpc.close()

  const answer = rpc['session.resume']({ session_id: created.session_id })
    .messages.filter(m => m.role === 'assistant').at(-1).content

  assert.match(answer, /opencode answered/, 'work already paid for must not be thrown away')
})

test('a cancelled group session does not stay stuck running', async () => {
  const { rpc } = harness({ opencode: slowBrain('opencode') })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'go' })
  await tick(80)
  await rpc.close()

  const active = rpc['session.active_list']().sessions
    .find(s => s.session_id === created.session_id || s.id === created.session_id)

  assert.ok(!active?.is_active, 'a restart must not find the session still answering')
})

test('a second prompt during a group round is refused', async () => {
  const { rpc } = harness({ opencode: slowBrain('opencode') })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'first' })
  await tick(80)

  assert.throws(() => rpc['prompt.submit']({ session_id: created.session_id, text: 'second' }),
    /still answering/, 'the existing busy guard must cover group rounds too')

  await rpc.close()
})

test('a participant aborted mid-round is reported, not silently dropped', async () => {
  const { rpc } = harness({ omp: slowBrain('omp') })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['omp'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'go' })
  await tick(80)
  await rpc.close()

  const answer = rpc['session.resume']({ session_id: created.session_id })
    .messages.filter(m => m.role === 'assistant').at(-1).content

  assert.match(answer, /omp/, 'the participant is named')
  assert.match(answer, /could not answer|aborted|shut down/i, 'and the reason is recorded')
})

test('events from a cancelled round only ever name its own session', async () => {
  const { rpc, events } = harness({ opencode: slowBrain('opencode') })
  const mine = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode'] })
  const other = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode'] })

  rpc['prompt.submit']({ session_id: mine.session_id, text: 'go' })
  await tick(80)
  await rpc.close()

  const leaked = events.filter(e => e.payload?.session_id === other.session_id
    && ['message.delta', 'message.complete'].includes(e.payload?.type ?? e.type))

  assert.equal(leaked.length, 0, 'late output must not land in another chat')
})
