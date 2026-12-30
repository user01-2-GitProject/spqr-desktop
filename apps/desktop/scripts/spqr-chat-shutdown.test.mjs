import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, test, vi } from 'vitest'

import { chatRpc, initSessions } from '../spqr-engine/chat.mjs'
import { makeBrain } from '../spqr-engine/brains/cli.mjs'

const skipSandbox = process.env.SPQR_SKIP_SANDBOX_TESTS === '1'

afterEach(() => vi.unstubAllEnvs())

async function withoutUserSetup(root) {
  await writeFile(path.join(root, 'auth.json'), '{"OPENAI_API_KEY":"fake"}')
  vi.stubEnv('CODEX_HOME', root)
  vi.stubEnv('SPQR_CONFIG_DIR', root)
  vi.stubEnv('SPQR_BRIDGE_LAUNCHER', '/bin/false')
}

test('SPQR shutdown aborts and joins an active provider turn', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'spqr-chat-shutdown-'))
  const project = path.join(root, 'project')
  await mkdir(project)
  await mkdir(path.join(root, 'engine'))
  initSessions(path.join(root, 'engine', 'sessions.json'))

  let resolveStarted
  let resolveAborted
  const started = new Promise(resolve => {
    resolveStarted = resolve
  })
  const aborted = new Promise(resolve => {
    resolveAborted = resolve
  })
  const brain = {
    id: 'opencode',
    label: 'Test provider',
    models: () => ['test-model'],
    async run({ signal }) {
      resolveStarted()
      await new Promise((resolve, reject) => {
        if (signal.aborted) {
          resolveAborted()
          reject(signal.reason)
          return
        }
        signal.addEventListener(
          'abort',
          () => {
            resolveAborted()
            reject(signal.reason)
          },
          { once: true }
        )
      })
    }
  }
  const chat = chatRpc({ broadcast() {}, defaultCwd: root, brains: { opencode: brain } })

  try {
    const session = chat['session.create']({ cwd: project })
    chat['prompt.submit']({ session_id: session.session_id, text: 'cancel on app shutdown' })
    await started
    await chat.close()
    await aborted
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('SPQR shutdown drops a provider turn still waiting in its startup queue', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'spqr-chat-queued-shutdown-'))
  initSessions(path.join(root, 'sessions.json'))
  let providerStarted = false
  const brain = {
    id: 'opencode',
    label: 'Test provider',
    models: () => ['test-model'],
    async run() {
      providerStarted = true
    }
  }
  const chat = chatRpc({ broadcast() {}, defaultCwd: root, brains: { opencode: brain } })

  try {
    const session = chat['session.create']({ cwd: root })
    chat['prompt.submit']({ session_id: session.session_id, text: 'do not start after shutdown' })
    assert.equal(
      chat['session.resume']({ session_id: session.session_id }).messages[0].content,
      'do not start after shutdown'
    )
    await chat.close()
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(providerStarted, false)
    const restored = chat['session.resume']({ session_id: session.session_id })
    assert.deepEqual(
      restored.messages.map(message => message.content),
      ['do not start after shutdown', 'SPQR shut down before this response started.']
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test.skipIf(skipSandbox)('a provider process aborted after partial output cannot complete the turn', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'spqr-provider-abort-'))
  await withoutUserSetup(root)
  const binary = path.join(root, 'fake-codex')
  const previousBinary = process.env.SPQR_CODEX_BIN
  await writeFile(
    binary,
    '#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"partial answer"}})+"\\n");setInterval(()=>{},1000)\n'
  )
  await chmod(binary, 0o755)
  process.env.SPQR_CODEX_BIN = binary

  try {
    const controller = new AbortController()
    let resolvePartial
    const partial = new Promise(resolve => {
      resolvePartial = resolve
    })
    const brain = makeBrain('codex')
    const run = brain.run({
      text: 'wait for shutdown',
      cwd: root,
      signal: controller.signal,
      onText: resolvePartial
    })

    assert.equal(await partial, 'partial answer')
    controller.abort(new Error('SPQR is shutting down'))
    await assert.rejects(run, error => error.name === 'AbortError' && error.cause?.message === 'SPQR is shutting down')
  } finally {
    if (previousBinary === undefined) delete process.env.SPQR_CODEX_BIN
    else process.env.SPQR_CODEX_BIN = previousBinary
    await rm(root, { recursive: true, force: true })
  }
})

test.skipIf(skipSandbox)('a provider process with partial output and a nonzero exit cannot complete the turn', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'spqr-provider-error-'))
  await withoutUserSetup(root)
  const binary = path.join(root, 'fake-codex')
  const previousBinary = process.env.SPQR_CODEX_BIN
  await writeFile(
    binary,
    '#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"partial answer"}})+"\\n");setTimeout(()=>process.exit(2),20)\n'
  )
  await chmod(binary, 0o755)
  process.env.SPQR_CODEX_BIN = binary

  try {
    const brain = makeBrain('codex')
    await assert.rejects(brain.run({ text: 'fail after partial output', cwd: root }), /exited with code 2/)
  } finally {
    if (previousBinary === undefined) delete process.env.SPQR_CODEX_BIN
    else process.env.SPQR_CODEX_BIN = previousBinary
    await rm(root, { recursive: true, force: true })
  }
})
