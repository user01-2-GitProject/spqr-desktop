import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, test, vi } from 'vitest'

import { reviewCommit, reviewList } from '../electron/git-review-ops'
import { bridgeFor, makeBrain, SPECS } from '../spqr-engine/brains/cli.mjs'
import { chatRpc, initSessions } from '../spqr-engine/chat.mjs'
import { forgetHistories } from '../spqr-engine/history.mjs'
import { startSpqrEngine } from '../spqr-engine/server.mjs'
import { MAX_FILE_BYTES, openInside } from '../spqr-engine/shown.mjs'

const skipSandbox = process.env.SPQR_SKIP_SANDBOX_TESTS === '1'

let root
let project
let events

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-chat-'))
  project = path.join(root, 'project')
  events = []
  fs.mkdirSync(project)
  fs.mkdirSync(path.join(root, 'engine'))
  fs.writeFileSync(path.join(root, 'auth.json'), '{"OPENAI_API_KEY":"fake"}')
  vi.stubEnv('CODEX_HOME', root)
  vi.stubEnv('SPQR_CONFIG_DIR', root)
  vi.stubEnv('SPQR_BRIDGE_LAUNCHER', '/bin/false')
  initSessions(path.join(root, 'engine', 'sessions.json'))
})

afterEach(() => {
  vi.unstubAllEnvs()
  delete process.env.SPQR_CODEX_BIN
  delete process.env.SPQR_AGY_BIN
  fs.rmSync(root, { recursive: true, force: true })
})

const waitFor = async check => {
  for (let i = 0; i < 200; i++) {
    const value = check()

    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('timed out')
}

const usage = { input: 0, output: 0, reasoning: 0, total: 0 }

function fakeBrain(calls, over = {}) {
  return {
    id: 'opencode',
    label: 'Fake',
    access: ['read_only', 'can_edit'],
    models: () => ['fake'],
    async run(options) {
      calls.push(options)

      return { text: `answer ${calls.length}`, resume: `agent-${calls.length}`, usage }
    },
    ...over
  }
}

const openChat = brain =>
  chatRpc({ broadcast: m => events.push(m.params), defaultCwd: project, brains: { opencode: brain } })

const completions = id => events.filter(e => e.type === 'message.complete' && e.session_id === id)

async function send(chat, id, text, extra = {}) {
  const before = completions(id).length

  chat['prompt.submit']({ session_id: id, text, ...extra })
  await waitFor(() => completions(id).length > before)
  await waitFor(() => !chat['session.resume']({ session_id: id }).running)
}

const contents = (chat, id) => chat['session.resume']({ session_id: id }).messages.map(m => m.content)

function script(name, body) {
  const file = path.join(root, name)

  fs.writeFileSync(file, body, { mode: 0o755 })

  return file
}

const running = marker =>
  fs
    .readdirSync('/proc')
    .filter(name => /^\d+$/.test(name))
    .filter(pid => {
      try {
        return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(marker)
      } catch {
        return false
      }
    })

test.skipIf(skipSandbox)('Stop ends the whole process tree, keeps the partial answer and leaves the chat usable', async () => {
  const marker = `spqr-stop-${path.basename(root)}`
  process.env.SPQR_CODEX_BIN = script(
    'fake-codex',
    `#!/bin/sh
setsid sh -c 'trap "" TERM HUP; setsid sh -c "trap \\"\\" TERM; while :; do sleep 1; done" ${marker}-2 & while :; do sleep 1; done' ${marker}-1 >/dev/null 2>&1 &
sleep 0.5
echo '{"type":"item.completed","item":{"type":"agent_message","text":"partial"}}'
exec sh -c 'while :; do sleep 1; done' ${marker}-3
`
  )
  const chat = openChat(makeBrain('codex'))
  const { session_id: id } = chat['session.create']({ cwd: project })

  chat['prompt.submit']({ session_id: id, text: 'go' })
  await waitFor(() => events.some(e => e.type === 'message.delta'))
  await waitFor(() => [1, 2, 3].every(n => running(`${marker}-${n}`).length))

  await chat['session.interrupt']({ session_id: id })

  assert.deepEqual(running(marker), [])
  assert.deepEqual(completions(id)[0].payload, { text: 'partial', status: 'interrupted' })
  assert.deepEqual(contents(chat, id), ['go', 'partial'])
  process.env.SPQR_CODEX_BIN = script(
    'fake-codex-2',
    `#!/bin/sh
text=$(cat | tr '\\n' ' ')
printf '{"type":"item.completed","item":{"type":"agent_message","text":"got: %s"}}\\n' "$text"
`
  )
  await send(chat, id, 'again')
  assert.match(contents(chat, id).at(-1), /User: go.*Assistant: partial.*again/)
})

test('Stop drops a turn that has not started yet', async () => {
  const calls = []
  const chat = openChat(fakeBrain(calls))
  const { session_id: id } = chat['session.create']({ cwd: project })

  chat['prompt.submit']({ session_id: id, text: 'go' })
  await chat['session.interrupt']({ session_id: id })
  await new Promise(resolve => setTimeout(resolve, 40))

  assert.equal(calls.length, 0)
  assert.equal(completions(id)[0].payload.status, 'interrupted')
  await send(chat, id, 'now')
  assert.equal(calls.length, 1)
})

test('a chat is read-only until it is switched, and the switch is refused mid-turn', async () => {
  const calls = []
  const chat = openChat(fakeBrain(calls))
  const { session_id: id, info } = chat['session.create']({ cwd: project })

  assert.equal(info.access, 'read_only')
  await send(chat, id, 'one')
  assert.equal(chat['session.access.set']({ session_id: id, access: 'can_edit' }).access, 'can_edit')
  assert.equal(events.findLast(e => e.type === 'session.info').payload.access, 'can_edit')
  chat['prompt.submit']({ session_id: id, text: 'two' })
  assert.throws(() => chat['session.access.set']({ session_id: id, access: 'read_only' }), /session busy/)
  assert.equal(chat['session.active_list']().sessions.find(s => s.id === id).status, 'working')
  await waitFor(() => calls.length === 2)
  assert.deepEqual(
    calls.map(c => c.access),
    ['read_only', 'can_edit']
  )
  await waitFor(() => !chat['session.resume']({ session_id: id }).running)
  assert.equal(chat['session.access.set']({ session_id: id, access: 'everything' }).access, 'read_only')
})

test('can_edit is refused for the disk, the home folder and an agent SPQR can not hold to a folder', () => {
  const chat = openChat(fakeBrain([]))

  for (const cwd of ['/', os.homedir(), path.dirname(os.homedir())]) {
    const { session_id: id } = chat['session.create']({ cwd })

    assert.throws(() => chat['session.access.set']({ session_id: id, access: 'can_edit' }), /project folder/)
  }

  const limited = openChat(fakeBrain([], { access: ['read_only'] }))
  const { session_id: id } = limited['session.create']({ cwd: project })

  assert.throws(() => limited['session.access.set']({ session_id: id, access: 'can_edit' }), /can not be used with "Can edit"/)
})

test('no way of giving a chat a folder lets an agent start in one that is refused', async () => {
  const link = path.join(root, 'link')
  const file = path.join(root, 'engine', 'sessions.json')
  const messages = [{ role: 'user', content: 'hi', row: 1, at: 1 }]
  const saved = {
    stored: 'chat_saved', title: '', cwd: '/var/tmp', brain: 'opencode', model: null, resume: null, started: 1, lastActive: 1,
    messages, access: 'can_edit'
  }

  fs.writeFileSync(file, JSON.stringify({ version: 1, sessions: [saved] }))
  initSessions(file)
  fs.symlinkSync('/var/tmp', link)
  process.env.SPQR_OPENCODE_BIN = script('fake-opencode', `#!/bin/sh\ntouch ${path.join(root, 'started')}\n`)

  const chat = openChat(makeBrain('opencode'))
  const moved = method => {
    const s = chat['session.create']({ cwd: project })

    chat['session.access.set']({ session_id: s.session_id, access: 'can_edit' })
    assert.equal(chat[method]({ session_id: s.session_id, session_key: s.session_key, cwd: link }).access, 'read_only')

    return s.session_id
  }

  try {
    chat['session.access.set']({ access: 'can_edit' })
    const created = chat['session.create']({ cwd: link })

    assert.equal(created.info.access, 'read_only')

    const ids = [
      created.session_id,
      chat['session.resume']({ session_id: 'chat_saved' }).session_id,
      chat['session.branch']({ session_id: 'chat_saved' }).session_id,
      moved('session.cwd.set'),
      moved('session.workspace.move')
    ]

    for (const id of ids) {
      assert.throws(() => chat['session.access.set']({ session_id: id, access: 'can_edit' }), /Open a project folder first/)
      await send(chat, id, 'go')
      assert.match(completions(id)[0].payload.text, /Open a project folder first/)
    }
    assert.ok(!fs.existsSync(path.join(root, 'started')))
  } finally {
    delete process.env.SPQR_OPENCODE_BIN
  }
})

test('Hermes is refused in both modes, because nothing SPQR starts can confine it', async () => {
  const chat = openChat(makeBrain('hermes'))
  const { session_id: id } = chat['session.create']({ cwd: project })

  assert.throws(() => chat['session.access.set']({ session_id: id, access: 'can_edit' }), /turned off in SPQR chat/)
  process.env.SPQR_HERMES_BIN = script('fake-hermes', `#!/bin/sh\ntouch ${path.join(root, 'started')}\n`)
  await send(chat, id, 'go')
  delete process.env.SPQR_HERMES_BIN
  assert.equal(completions(id)[0].payload.status, 'error')
  assert.match(completions(id)[0].payload.text, /turned off in SPQR chat/)
  assert.ok(!fs.existsSync(path.join(root, 'started')))
})

test('the agent picker offers only agents that work in SPQR', () => {
  const chat = openChat(fakeBrain([]))

  assert.deepEqual(chat['model.options']({}).providers.map(p => p.slug).sort(), ['agy', 'claude', 'codex', 'opencode'])
})

test('access picked before the first message applies to the next new chat only', () => {
  const chat = openChat(fakeBrain([]))

  chat['session.access.set']({ access: 'can_edit' })
  assert.equal(chat['session.create']({ cwd: project }).info.access, 'can_edit')
  assert.equal(chat['session.create']({ cwd: project }).info.access, 'read_only')
})

test('a new chat starts in the active project unless a folder is named', () => {
  let active = project
  const chat = chatRpc({
    broadcast: () => {},
    defaultCwd: '/',
    getDefaultCwd: () => active,
    brains: { opencode: fakeBrain([]) }
  })

  assert.equal(chat['session.create']({}).info.cwd, project)
  assert.equal(chat['session.create']({ cwd: root }).info.cwd, root)
  active = undefined
  assert.equal(chat['session.create']({}).info.cwd, '/')
})

test('a missing project folder is named, not blamed on the agent', async () => {
  const chat = openChat(makeBrain('opencode'))
  const { session_id: id } = chat['session.create']({ cwd: path.join(root, 'gone') })

  await send(chat, id, 'go')
  assert.match(completions(id)[0].payload.text, /project folder .*gone is missing/)
})

test('a turn SPQR refuses carries its own reason, and an agent that fails after its start does not', async () => {
  const surface = async (brain, { access, cwd = project, before } = {}) => {
    const chat = openChat(brain)
    const { session_id: id } = chat['session.create']({ cwd })

    if (access) chat['session.access.set']({ session_id: id, access })
    before?.()
    await send(chat, id, 'go')
    const { error_surface, text } = completions(id)[0].payload

    assert.deepEqual(events.find(e => e.type === 'error' && e.session_id === id).payload.error_surface, error_surface)
    if (error_surface.code === 'agent_refused') assert.equal(text, `${error_surface.provider_label} was not started. ${error_surface.message}`)

    return error_surface
  }
  const refused = async (reason, ...args) => {
    const { code, message, retryable } = await surface(...args)

    assert.deepEqual([code, retryable], ['agent_refused', false])
    assert.match(message, reason)
  }
  const { PATH } = process.env
  const gone = path.join(root, 'gone')

  await refused(/^Hermes is turned off in SPQR chat/, makeBrain('hermes'))
  await refused(/^Open a project folder first/, makeBrain('opencode'), { cwd: '/' })
  await refused(/^The project folder .*gone is missing/, makeBrain('opencode'), { cwd: gone })
  fs.mkdirSync(gone)
  await refused(/^The project folder .*gone is missing/, makeBrain('opencode'), {
    access: 'can_edit',
    cwd: gone,
    before: () => fs.rmdirSync(gone)
  })

  try {
    process.env.SPQR_OPENCODE_BIN = 'no-such-agent'
    await refused(/^opencode is not installed/, makeBrain('opencode'))
    process.env.SPQR_OPENCODE_BIN = script('fake-opencode', '#!/bin/sh\nexit 1\n')
    process.env.PATH = path.join(root, 'empty')
    await refused(/^"pasta" is not installed/, makeBrain('opencode'))
  } finally {
    process.env.PATH = PATH
    delete process.env.SPQR_OPENCODE_BIN
  }

  const failing = fakeBrain([], {
    async run({ onStart }) {
      onStart()
      throw new Error('it broke')
    }
  })

  assert.deepEqual(await surface(failing), { layer: 'runtime', code: 'agent_failed', provider_label: 'Fake' })
})

test('an editing turn starts only when it can be undone, or the user accepted that it can not', async () => {
  const stores = () => fs.readdirSync(path.join(root, 'engine', 'history'))
  const calls = []
  const chat = openChat(fakeBrain(calls))
  const { session_id: id } = chat['session.create']({ cwd: project })
  const edit = extra => chat['session.access.set']({ session_id: id, access: 'can_edit', ...extra })
  const prepare = () => chat['session.undo.prepare']({ session_id: id })
  const access = () => chat['session.access.get']({ session_id: id }).access

  fs.writeFileSync(path.join(project, 'a.txt'), 'one')
  await send(chat, id, 'look')
  assert.ok(!fs.existsSync(path.join(root, 'engine', 'history')))

  edit()
  await send(chat, id, 'change it')
  assert.equal(calls.length, 2)
  assert.equal(stores().length, 1)
  assert.deepEqual(await prepare(), { problem: null })

  await forgetHistories(() => false)
  execFileSync('git', ['init', '-q', path.join(project, 'nested')])
  await send(chat, id, 'change it again')
  assert.equal(calls.length, 2)
  assert.equal(access(), 'read_only')
  assert.match(contents(chat, id).at(-1), /^Fake was not started\. .*could not be undone.*nested.*Can edit/s)
  assert.match((await prepare()).problem, /nested/)

  edit({ without_undo: true })
  await send(chat, id, 'go on')
  assert.equal(calls.length, 3)

  initSessions(path.join(root, 'engine', 'sessions.json'))
  const later = openChat(fakeBrain(calls))
  const saved = later['session.resume']({ session_id: chat['session.resume']({ session_id: id }).stored_session_id })

  await send(later, saved.session_id, 'after a restart')
  assert.equal(calls.length, 4)

  const other = path.join(root, 'other')

  execFileSync('git', ['init', '-q', path.join(other, 'nested')])
  later['session.cwd.set']({ session_id: saved.session_id, cwd: other })
  later['session.access.set']({ session_id: saved.session_id, access: 'can_edit' })
  await send(later, saved.session_id, 'elsewhere')
  assert.equal(calls.length, 4)
})

test('Keep waits for an editing turn to end, not for a read-only one', async () => {
  let kept
  const chat = openChat(
    fakeBrain([], {
      async run({ cwd }) {
        fs.writeFileSync(path.join(cwd, 'a.txt'), String(Math.random()))
        const { seen } = (await reviewList(cwd, 'uncommitted', null, 'git')).plain

        kept = await reviewCommit(cwd, '', false, 'git', seen)

        return { text: 'done', resume: null, usage }
      }
    })
  )
  const { session_id: id } = chat['session.create']({ cwd: project })

  chat['session.access.set']({ session_id: id, access: 'can_edit' })
  await send(chat, id, 'edit')
  assert.deepEqual(kept, { ok: false, refused: 'working' })
  chat['session.access.set']({ session_id: id, access: 'read_only' })
  await send(chat, id, 'look')
  assert.deepEqual(kept, { ok: true })
})

test('a new chat takes over that its changes can not be undone, and a refused folder is not copied', async () => {
  const calls = []
  const chat = openChat(fakeBrain(calls))

  execFileSync('git', ['init', '-q', path.join(project, 'nested')])
  assert.match((await chat['session.undo.prepare']({ cwd: project })).problem, /nested/)
  chat['session.access.set']({ access: 'can_edit', cwd: project, without_undo: true })

  const { session_id: id } = chat['session.create']({ cwd: project })

  await send(chat, id, 'go')
  assert.equal(calls.length, 1)

  const other = path.join(root, 'other')

  execFileSync('git', ['init', '-q', path.join(other, 'nested')])
  chat['session.access.set']({ access: 'can_edit', cwd: project, without_undo: true })
  await send(chat, chat['session.create']({ cwd: other }).session_id, 'accepted for another folder')
  assert.equal(calls.length, 1)
  assert.deepEqual(await chat['session.undo.prepare']({ cwd: os.homedir() }), { problem: null })
  assert.ok(!fs.existsSync(path.join(root, 'engine', 'history')) || !fs.readdirSync(path.join(root, 'engine', 'history')).length)
})

test('moving a chat to another folder takes the edit permission away', () => {
  const chat = openChat(fakeBrain([]))
  const { session_id: id } = chat['session.create']({ cwd: project })

  chat['session.access.set']({ session_id: id, access: 'can_edit' })
  const info = chat['session.cwd.set']({ session_id: id, cwd: root })

  assert.equal(info.cwd, root)
  assert.equal(info.access, 'read_only')
})

test('rewind, edit and branch hand the agent only the messages that are left', async () => {
  const calls = []
  const chat = openChat(fakeBrain(calls))
  const { session_id: id } = chat['session.create']({ cwd: project })

  await send(chat, id, 'first')
  await send(chat, id, 'second')
  assert.equal(calls[1].resume, 'agent-1')

  const rows = chat['session.resume']({ session_id: id }).messages
  const receipt = chat['session.rewind']({ session_id: id, target_message_id: rows[2].row_id })

  assert.equal(receipt.rewound_count, 1)
  assert.equal(receipt.target_message.content, 'second')
  await send(chat, id, 'third')
  assert.equal(calls[2].resume, null)
  assert.match(calls[2].text, /first[\s\S]*answer 1[\s\S]*third/)
  assert.doesNotMatch(calls[2].text, /second/)

  const child = chat['session.branch']({ session_id: id, count: 2, idempotency_key: 'k' })

  assert.deepEqual(
    child.messages.map(m => m.content),
    ['first', 'answer 1']
  )
  assert.equal(chat['session.branch']({ session_id: id, count: 2, idempotency_key: 'k' }).session_id, child.session_id)

  await send(chat, id, 'edited', { confirm_truncate: true, truncate_before_user_ordinal: 0 })
  assert.deepEqual(contents(chat, id), ['edited', 'answer 4'])
  assert.equal(calls[3].text, 'edited')
  assert.equal(calls[3].resume, null)
})

test('rename and close keep a chat that has messages', async () => {
  const chat = openChat(fakeBrain([]))
  const { session_id: id, stored_session_id: stored } = chat['session.create']({ cwd: project })

  await send(chat, id, 'hello')
  assert.equal(chat['session.title']({ session_id: id, title: ' New name ' }).title, 'New name')
  await chat['session.close']({ session_id: id })
  assert.deepEqual(contents(chat, stored), ['hello', 'answer 1'])
  assert.ok(fs.existsSync(project))
})

test('attached files are private copies whose paths reach the agent once', async () => {
  const calls = []
  const chat = openChat(fakeBrain(calls))
  const { session_id: id } = chat['session.create']({ cwd: project })
  const image = chat['image.attach_bytes']({
    session_id: id,
    filename: '../../evil name.png',
    content_base64: Buffer.from('png').toString('base64')
  })

  assert.equal(fs.statSync(image.path).mode & 0o777, 0o600)
  assert.ok(image.path.startsWith(path.join(root, 'engine', 'attachments')))
  assert.match(path.basename(image.path), /^[0-9a-f]{8}-evil-name\.png$/)
  await send(chat, id, 'look')
  await send(chat, id, 'more')
  assert.ok(calls[0].text.includes(image.path))
  assert.ok(!calls[1].text.includes(image.path))

  fs.writeFileSync(path.join(project, 'own.txt'), 'x')
  fs.writeFileSync(path.join(root, 'other file.txt'), 'x')
  const attach = file => chat['file.attach']({ session_id: id, path: file, name: path.basename(file) })

  assert.equal(attach(path.join(project, 'own.txt')).ref_text, `@file:${path.join(project, 'own.txt')}`)
  assert.equal(attach(path.join(root, 'other file.txt')).uploaded, true)
  assert.throws(() => attach(root), /not a file/)
  fs.symlinkSync(path.join(root, 'other file.txt'), path.join(project, 'innocent.txt'))
  fs.symlinkSync(root, path.join(project, 'folder'))
  for (const link of ['innocent.txt', 'folder/other file.txt']) {
    assert.throws(() => attach(path.join(project, link)), /a link to a file outside the project/)
    assert.throws(() => chat['image.attach']({ session_id: id, path: path.join(project, link) }), /a link to a file/)
  }
  fs.truncateSync(path.join(root, 'other file.txt'), 26 * 1024 * 1024)
  assert.throws(() => attach(path.join(root, 'other file.txt')), /larger than 25 MB/)
})

test('no agent is started with a bypass flag, and message text is never read as a flag', () => {
  const text = '--yolo'

  for (const [id, spec] of Object.entries(SPECS)) {
    for (const access of spec.access) {
      const args = spec.args({ text, access, cwd: project, home: root, attachments: root })
      const at = args.indexOf(text)

      assert.ok(!args.some(a => /dangerously|bypass|^--auto$|danger-full/.test(a)), id)
      assert.ok(at < 0 || args[at - 1] === '--', `${id} passes text unguarded`)
    }
  }

  const flags = (id, access) =>
    SPECS[id].args({ text, access, cwd: project, home: root, attachments: root, resume: 'r' }).join(' ')

  assert.match(flags('codex', 'read_only'), /--sandbox read-only .*resume r/)
  assert.match(flags('codex', 'can_edit'), /--sandbox workspace-write .*resume r/)
  assert.match(flags('claude', 'read_only'), /--restricted .*--tools Read,Glob,Grep /)
  assert.match(flags('claude', 'can_edit'), /--restricted .*--permission-mode acceptEdits/)
})

test('an agent gets its own bridge slot only when this machine has it', () => {
  const env = { SPQR_BRIDGE_LAUNCHER: script('launcher', '#!/bin/sh\n'), SPQR_CONFIG_DIR: root }

  assert.equal(bridgeFor('codex', env), null)
  fs.writeFileSync(path.join(root, 'codex.token'), 'secret-value')

  const bridge = bridgeFor('codex', env)
  const args = SPECS.codex.args({ access: 'read_only', bridge }).join(' ')

  assert.deepEqual(bridge, { launcher: env.SPQR_BRIDGE_LAUNCHER, slot: 'codex' })
  assert.ok(args.includes('mcp_servers.spqr.command="/usr/bin/python3"'))
  assert.ok(!args.includes('secret-value') && !args.includes(root))
})

test.skipIf(skipSandbox)('the sandbox holds an agent to the project folder', async () => {
  const outside = path.join(root, 'outside.txt')
  const inside = path.join(project, 'inside.txt')
  const bin = path.join(project, 'fake-opencode')

  fs.mkdirSync(path.join(project, '.git'))
  fs.writeFileSync(
    bin,
    `#!/bin/sh
echo x > "${outside}"
echo x > "${inside}"
echo x > "${project}/.git/hook"
echo '{"type":"text","part":{"text":"done"}}'
`,
    { mode: 0o755 }
  )
  process.env.SPQR_OPENCODE_BIN = bin

  try {
    const run = access => makeBrain('opencode').run({ text: 'go', cwd: project, access, home: path.join(root, 'engine') })

    assert.equal((await run('read_only')).text, 'done')
    assert.ok(!fs.existsSync(inside))
    await run('can_edit')
    assert.ok(fs.existsSync(inside))
    assert.ok(!fs.existsSync(outside))
    assert.ok(!fs.existsSync(path.join(project, '.git', 'hook')))
  } finally {
    delete process.env.SPQR_OPENCODE_BIN
  }
})

test('the sidebar can rename and delete a saved chat, with the token, without touching the project', async () => {
  const home = path.join(root, 'server')
  const row = id => ({
    stored: id, title: 'Old', cwd: project, brain: 'opencode', model: null, resume: null, started: 1, lastActive: 1,
    messages: [{ role: 'user', content: 'hi', row: 1, at: 1 }], access: 'can_edit'
  })
  const file = path.join(project, 'keep.txt')
  const copies = path.join(home, 'attachments', 'chat_a')

  fs.mkdirSync(copies, { recursive: true })
  fs.writeFileSync(file, 'x')
  fs.writeFileSync(path.join(home, 'sessions.json'), JSON.stringify({ version: 1, sessions: [row('chat_a'), row('..')] }))

  const engine = await startSpqrEngine({ home, cwd: project, port: 0, token: 'test-token', logUnknown: false })
  const call = (method, id, body, token = 'test-token') =>
    fetch(`${engine.baseUrl}/api/sessions/${id}`, { method, body, headers: { authorization: `Bearer ${token}` } })
  const saved = () => JSON.parse(fs.readFileSync(path.join(home, 'sessions.json'), 'utf8')).sessions

  try {
    assert.equal((await call('DELETE', 'chat_a', undefined, 'wrong')).status, 401)
    assert.equal((await call('PATCH', 'chat_a', '{"title":5}')).status, 400)
    assert.equal((await call('PATCH', 'chat_a', '{nope')).status, 400)
    assert.equal((await call('PATCH', 'missing', '{"title":"x"}')).status, 404)
    assert.deepEqual(await (await call('PATCH', 'chat_a', '{"title":" New "}')).json(), { ok: true, title: 'New' })
    assert.equal(saved().find(s => s.stored === 'chat_a').title, 'New')
    assert.equal((await call('DELETE', 'chat_a')).status, 200)
    assert.equal((await call('DELETE', '%2E%2E%2F')).status, 404)
    assert.ok(!saved().some(s => s.stored === 'chat_a'))
    assert.ok(!fs.existsSync(copies))
    assert.ok(fs.existsSync(file))
  } finally {
    await engine.close()
  }
})

test('deleting a chat stops its agent first and leaves other folders alone', async () => {
  let stopped = false
  const chat = openChat(
    fakeBrain([], {
      run: ({ signal }) =>
        new Promise((resolve, reject) =>
          signal.addEventListener('abort', () => {
            stopped = true
            reject(new Error('aborted'))
          })
        )
    })
  )
  const { session_id: id } = chat['session.create']({ cwd: project })

  chat['prompt.submit']({ session_id: id, text: 'go' })
  await new Promise(resolve => setTimeout(resolve, 40))
  await chat['session.delete']({ session_id: id })
  assert.equal(stopped, true)
  assert.throws(() => chat['session.resume']({ session_id: id }), /session not found/)
})

test('a failed answer names the agent that failed', async () => {
  const chat = openChat(fakeBrain([], { run: () => Promise.reject(new Error('boom')) }))
  const { session_id: id } = chat['session.create']({ cwd: project })

  await send(chat, id, 'go')
  assert.equal(completions(id)[0].payload.error_surface.provider_label, 'Fake')
})

test('an agent picked before the chat exists answers its first message', async () => {
  const picked = []
  const chat = chatRpc({
    broadcast: m => events.push(m.params),
    defaultCwd: project,
    brains: { opencode: fakeBrain([]), codex: fakeBrain(picked, { id: 'codex', models: () => ['codex'] }) }
  })
  const { session_id: id } = chat['session.create']({ cwd: project, provider: 'codex', model: 'codex' })

  await send(chat, id, 'go')
  assert.equal(picked.length, 1)
  assert.equal(picked[0].model, 'codex')

  const unknown = chat['session.create']({ cwd: project, provider: 'nobody' })

  assert.equal(unknown.info.provider, 'opencode')
})

test('running a prompt again keeps its files; changing its words does not bring them back', async () => {
  const calls = []
  const chat = openChat(fakeBrain(calls))
  const { session_id: id } = chat['session.create']({ cwd: project })
  const image = chat['image.attach_bytes']({ session_id: id, filename: 'a.png', content_base64: 'aGk=' })
  const again = text => ({ confirm_truncate: true, truncate_before_user_ordinal: 0, text })

  await send(chat, id, '@file:/x/note.txt\n\nread it')
  await send(chat, id, 'read it', again('read it'))
  assert.match(calls[1].text, /@file:\/x\/note\.txt/)
  assert.ok(calls[1].text.includes(image.path))

  await send(chat, id, 'something else', again('something else'))
  assert.ok(!/note\.txt|a\.png/.test(calls[2].text))
})

test('reopened chats say which app version they speak, and none are archived', async () => {
  const chat = openChat(fakeBrain([]))
  const { session_id: id } = chat['session.create']({ cwd: project })

  await send(chat, id, 'hi')
  assert.equal(chat['session.resume']({ session_id: id }).info.desktop_contract, 8)

  const engine = await startSpqrEngine({ home: path.join(root, 'engine'), cwd: project, port: 0, token: 't', logUnknown: false })
  const list = async archived =>
    (await (await fetch(`${engine.baseUrl}/api/profiles/sessions?archived=${archived}`, { headers: { authorization: 'Bearer t' } })).json()).sessions

  try {
    assert.ok((await list('exclude')).length > 0)
    assert.equal((await list('only')).length, 0)
  } finally {
    await engine.close()
  }
})

test('the settings pages get a field for every default setting', async () => {
  const engine = await startSpqrEngine({ home: path.join(root, 'engine'), cwd: project, port: 0, token: 't', logUnknown: false })

  try {
    const { fields } = await (
      await fetch(`${engine.baseUrl}/api/config/schema`, { headers: { authorization: 'Bearer t' } })
    ).json()

    assert.deepEqual(fields.fallback_providers, { type: 'list', category: 'general' })
    assert.equal(fields['fallback.min_switch_reset_seconds'].type, 'number')
    assert.ok(!('fallback' in fields))
  } finally {
    await engine.close()
  }
})

test('a branch has its own copies of the files, and deleting either chat leaves the other whole', async () => {
  const calls = []
  const chat = openChat(fakeBrain(calls))
  const copiesOf = messages => messages.flatMap(m => m.content.match(/@file:\S+/g) || []).map(ref => ref.slice(6))
  const start = async name => {
    const { session_id: id } = chat['session.create']({ cwd: project })
    const image = chat['image.attach_bytes']({ session_id: id, filename: `${name}.png`, content_base64: 'aGk=' }).path
    const note = path.join(root, `${name}.txt`)

    fs.writeFileSync(note, name)
    const { ref_text: ref } = chat['file.attach']({ session_id: id, path: note, name: `${name}.txt` })

    await send(chat, id, `${ref}\n\nlook`)

    return { id, image, child: chat['session.branch']({ session_id: id }) }
  }

  const first = await start('first')
  const [own] = copiesOf(contents(chat, first.id).map(content => ({ content })))
  const [copied] = copiesOf(first.child.messages)

  assert.notEqual(copied, own)
  assert.equal(fs.readFileSync(copied, 'utf8'), 'first')
  assert.equal(fs.statSync(path.dirname(copied)).mode & 0o777, 0o700)
  await chat['session.delete']({ session_id: first.id })
  assert.ok(!fs.existsSync(own))

  await send(chat, first.child.session_id, 'and now?')
  const replayed = calls.at(-1).text
  const image = path.join(path.dirname(copied), path.basename(first.image))

  assert.ok(replayed.includes(copied) && replayed.includes(image))
  assert.ok(fs.existsSync(image))
  assert.ok(!replayed.includes(path.dirname(own)))

  const second = await start('second')
  const [kept] = copiesOf(contents(chat, second.id).map(content => ({ content })))

  await chat['session.delete']({ session_id: second.child.session_id })
  assert.ok(fs.existsSync(kept) && fs.existsSync(second.image))
})

test('a chat whose agent has no memory of it any more gets the conversation again', async () => {
  const calls = []
  let known = true
  const chat = openChat(fakeBrain(calls, { remembers: () => known }))
  const { session_id: id } = chat['session.create']({ cwd: project })

  await send(chat, id, 'first')
  await send(chat, id, 'second')
  assert.equal(calls[1].resume, 'agent-1')
  known = false
  await send(chat, id, 'third')
  assert.equal(calls[2].resume, null)
  assert.match(calls[2].text, /first[\s\S]*second[\s\S]*third/)
})

test("deleting a chat, or its falling off the saved list, removes its agents' memory", async () => {
  const chat = openChat(fakeBrain([]))
  const engine = path.join(root, 'engine')
  const { session_id: id, stored_session_id: stored } = chat['session.create']({ cwd: project })
  const memory = path.join(engine, 'agents', stored)

  await send(chat, id, 'hi')
  fs.mkdirSync(path.join(memory, 'claude'), { recursive: true })
  for (const kind of ['agents', 'attachments']) fs.mkdirSync(path.join(engine, kind, 'chat_gone'), { recursive: true })
  initSessions(path.join(engine, 'sessions.json'))
  assert.ok(fs.existsSync(memory))
  for (const kind of ['agents', 'attachments']) assert.ok(!fs.existsSync(path.join(engine, kind, 'chat_gone')))

  await chat['session.delete']({ session_id: id })
  assert.ok(!fs.existsSync(memory))
})

const preview = (chat, id) => chat['spqr.preview']({ session_id: id })
const editing = (chat, id) => chat['session.access.set']({ session_id: id, access: 'can_edit' })
const write = (name, text = name) => {
  fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true })
  fs.writeFileSync(path.join(project, name), text)
}

test('a file the agent names is shown, and the line naming it never reaches the chat', async () => {
  const pieces = ['Here it is.\n\n', '[', '[show', ': page.html', ']]', '\nTry [[it]].']
  const chat = openChat(
    fakeBrain([], {
      async run({ onText }) {
        write('page.html')
        write('newer.png')
        pieces.forEach(onText)

        return { text: pieces.join(''), resume: 'r', usage }
      }
    })
  )
  const { session_id: id } = chat['session.create']({ cwd: project })

  editing(chat, id)
  await send(chat, id, 'make a page')

  const streamed = events.filter(e => e.type === 'message.delta').map(e => e.payload.text).join('')

  assert.equal(streamed, 'Here it is.\n\nTry [[it]].')
  assert.equal(contents(chat, id).at(-1), 'Here it is.\n\nTry [[it]].')

  const { turn, results } = await preview(chat, id)

  assert.deepEqual(results.map(r => [r.path, r.kind, r.agent]), [['page.html', 'html', 'Fake']])
  assert.deepEqual([turn.agent, turn.task, turn.state], ['Fake', 'make a page', 'finished'])
  assert.deepEqual(turn.changed.files.map(f => f.path).sort(), ['newer.png', 'page.html'])

  initSessions(path.join(root, 'engine', 'sessions.json'))
  assert.deepEqual((await preview(openChat(fakeBrain([])), chat['session.resume']({ session_id: id }).stored_session_id)).results, results)
})

test('without a named file the newest visual change of the turn is shown, while it runs', async () => {
  let finish
  const chat = openChat(
    fakeBrain([], {
      async run() {
        write('site/index.html', '<h1>one</h1>')
        await new Promise(resolve => (finish = resolve))
        write('site/chart.png')
        write('README.md')

        return { text: 'done', resume: 'r', usage }
      }
    })
  )
  const { session_id: id } = chat['session.create']({ cwd: project })

  write('old.html')
  editing(chat, id)
  chat['prompt.submit']({ session_id: id, text: 'go' })

  const live = await waitFor(() => events.find(e => e.type === 'spqr.preview' && e.payload.results.length))

  assert.equal(live.payload.turn.state, 'working')
  assert.equal(live.payload.results[0].path, 'site/index.html')
  assert.deepEqual(live.payload.turn.changed.files, [{ path: 'site/index.html', change: 'new' }])

  finish()
  await waitFor(() => completions(id).length)
  assert.deepEqual((await preview(chat, id)).results.map(r => r.path), ['site/chart.png', 'site/index.html'])

  chat['session.rewind']({ session_id: id, target_message_id: chat['session.resume']({ session_id: id }).messages[0].id })
  assert.deepEqual((await preview(chat, id)).results, [])
})

test('a file outside the project, a link out of it and a special file are never shown', async () => {
  const names = ['../secret.html', path.join(root, 'secret.html'), 'link.html', 'linked/secret.html', 'pipe.html', 'gone.html', 'notes.txt']
  const chat = openChat(
    fakeBrain([], { run: async () => ({ text: names.map(n => `[[show: ${n}]]`).join('\n'), resume: 'r', usage }) })
  )
  const { session_id: id } = chat['session.create']({ cwd: project })

  fs.writeFileSync(path.join(root, 'secret.html'), 'secret')
  fs.symlinkSync(path.join(root, 'secret.html'), path.join(project, 'link.html'))
  fs.symlinkSync(root, path.join(project, 'linked'))
  execFileSync('mkfifo', [path.join(project, 'pipe.html')])
  write('notes.txt')
  await send(chat, id, 'go')

  assert.deepEqual((await preview(chat, id)).results, [])
  for (const [name, code] of [['../secret.html', 'outside'], ['link.html', 'outside'], ['linked/secret.html', 'outside'], ['pipe.html', 'special'], ['.', 'special'], ['gone.html', 'missing']]) {
    await assert.rejects(openInside(project, name), { code }, name)
  }
  fs.closeSync(fs.openSync(path.join(project, 'big.png'), 'w'))
  fs.truncateSync(path.join(project, 'big.png'), MAX_FILE_BYTES + 1)
  await assert.rejects(openInside(project, 'big.png'), { code: 'large' })
})

test('a stopped and a failed turn say so, and a project without a page that opens alone says that', async () => {
  let fail = false
  const chat = openChat(
    fakeBrain([], {
      run: ({ signal }) =>
        new Promise((_, reject) => (fail ? reject(new Error('no')) : signal.addEventListener('abort', () => reject(new Error('x')))))
    })
  )
  const { session_id: id } = chat['session.create']({ cwd: project })

  assert.equal((await preview(chat, id)).needs_build, false)
  write('package.json', '{"scripts":{"dev":"vite"}}')
  write('index.html', '<script type="module" src="/src/main.tsx"></script>')
  chat['prompt.submit']({ session_id: id, text: 'go' })
  await waitFor(() => events.some(e => e.type === 'spqr.preview'))
  await chat['session.interrupt']({ session_id: id })
  assert.equal((await preview(chat, id)).turn.state, 'stopped')
  fail = true
  await send(chat, id, 'again')
  assert.equal((await preview(chat, id)).turn.state, 'failed')
  assert.equal((await preview(chat, id)).needs_build, true)
})
