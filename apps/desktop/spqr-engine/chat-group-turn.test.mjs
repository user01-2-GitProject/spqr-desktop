// A group turn asks each participant in order and saves one labelled answer.
// Run: node --test spqr-engine/
import assert from 'node:assert/strict'
import test from 'node:test'

import { chatRpc } from './chat.mjs'

const usage = { input: 0, output: 0, reasoning: 0, total: 0 }

/** A brain that records what it was asked and answers predictably. */
function fakeBrain(id, { fail = false, answer } = {}) {
  const calls = []

  return {
    id,
    label: id,
    calls,
    models: () => [`${id}-model`],
    run: async ({ text, resume, signal }) => {
      calls.push({ text, resume })

      if (fail) {throw new Error(`${id} is down`)}

      if (signal?.aborted) {throw new Error('aborted')}

      return { text: answer ?? `${id} says hello`, resume: `${id}-resume-${calls.length}`, usage }
    }
  }
}

function harness(brains) {
  const events = []
  const rpc = chatRpc({
    broadcast: (type, payload) => events.push({ type, payload }),
    defaultCwd: '/tmp',
    childEnv: {},
    brains
  })

  return { rpc, events }
}

const settle = async (rpc, id) => {
  for (let i = 0; i < 100; i++) {
    await new Promise(resolve => setTimeout(resolve, 10))

    if (!rpc['session.active_list']().sessions.some(s => (s.session_id === id || s.id === id) && s.is_active)) {
      const view = rpc['session.resume']({ session_id: id })

      if (view.messages.length >= 2) {return view}
    }
  }

  throw new Error('turn did not finish')
}

test('a group turn asks every participant, in the listed order', async () => {
  const opencode = fakeBrain('opencode')
  const omp = fakeBrain('omp')
  const { rpc } = harness({ opencode, omp })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['omp', 'opencode'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'what is the plan' })
  await settle(rpc, created.session_id)

  assert.equal(omp.calls.length, 1)
  assert.equal(opencode.calls.length, 1)
  assert.match(omp.calls[0].text, /what is the plan/)
})

test('a later participant sees the answers already given this round', async () => {
  const opencode = fakeBrain('opencode', { answer: 'build it in rust' })
  const omp = fakeBrain('omp')
  const { rpc } = harness({ opencode, omp })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode', 'omp'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'what language' })
  await settle(rpc, created.session_id)

  assert.match(omp.calls[0].text, /what language/, 'still sees the user turn')
  assert.match(omp.calls[0].text, /build it in rust/, 'and the answer opencode just gave')
  assert.doesNotMatch(opencode.calls[0].text, /omp/, 'the first participant sees no later answer')
})

test('the round is saved as one assistant message naming each participant', async () => {
  const { rpc } = harness({ opencode: fakeBrain('opencode'), omp: fakeBrain('omp') })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode', 'omp'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'hello all' })
  const view = await settle(rpc, created.session_id)
  const assistant = view.messages.filter(m => m.role === 'assistant')

  assert.equal(assistant.length, 1, 'one turn, not one message per participant')
  assert.match(assistant[0].content, /opencode/)
  assert.match(assistant[0].content, /omp/)
  assert.match(assistant[0].content, /opencode says hello/)
  assert.match(assistant[0].content, /omp says hello/)
})

test('each participant keeps its own resume id', async () => {
  const { rpc } = harness({ opencode: fakeBrain('opencode'), omp: fakeBrain('omp') })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode', 'omp'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'first' })
  await settle(rpc, created.session_id)
  const view = rpc['session.resume']({ session_id: created.session_id })

  assert.equal(view.info.participant_state.opencode.resume, 'opencode-resume-1')
  assert.equal(view.info.participant_state.omp.resume, 'omp-resume-1')
})

test('a second round resumes each participant from its own history', async () => {
  const opencode = fakeBrain('opencode')
  const omp = fakeBrain('omp')
  const { rpc } = harness({ opencode, omp })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode', 'omp'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'first' })
  await settle(rpc, created.session_id)
  rpc['prompt.submit']({ session_id: created.session_id, text: 'second' })

  for (let i = 0; i < 100 && opencode.calls.length < 2; i++) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }

  assert.equal(opencode.calls[1].resume, 'opencode-resume-1')
  assert.equal(omp.calls[1].resume, 'omp-resume-1')
})

test('one participant failing does not discard the others', async () => {
  const opencode = fakeBrain('opencode')
  const broken = fakeBrain('omp', { fail: true })
  const { rpc } = harness({ opencode, omp: broken })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode', 'omp'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'hello' })
  const view = await settle(rpc, created.session_id)
  const answer = view.messages.filter(m => m.role === 'assistant').at(-1).content

  assert.match(answer, /opencode says hello/, 'the good answer survives')
  assert.match(answer, /omp/, 'the failed participant is still named')
  assert.match(answer, /is down|could not answer/, 'and its failure is reported')
})

test('a group chat stays usable after a participant fails', async () => {
  const { rpc } = harness({ opencode: fakeBrain('opencode'), omp: fakeBrain('omp', { fail: true }) })
  const created = rpc['session.create']({ cwd: '/tmp', kind: 'group', participants: ['opencode', 'omp'] })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'one' })
  await settle(rpc, created.session_id)

  assert.doesNotThrow(() => rpc['prompt.submit']({ session_id: created.session_id, text: 'two' }),
    'the session must not be stuck running')
})

test('an individual chat still answers with its single brain', async () => {
  const opencode = fakeBrain('opencode')
  const omp = fakeBrain('omp')
  const { rpc } = harness({ opencode, omp })
  const created = rpc['session.create']({ cwd: '/tmp' })

  rpc['prompt.submit']({ session_id: created.session_id, text: 'solo' })
  await settle(rpc, created.session_id)

  assert.equal(omp.calls.length, 0, 'a group round must not leak into individual chat')
  assert.equal(opencode.calls.length, 1)
})
