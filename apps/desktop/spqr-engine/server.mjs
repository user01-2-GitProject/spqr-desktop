#!/usr/bin/env node
// SPQR engine: the agent-neutral backend SPQR Desktop talks to instead of Hermes.
//
// The desktop app (a Hermes Desktop fork) speaks the Hermes gateway protocol: REST under
// /api/* plus one JSON-RPC WebSocket at /api/ws. This server answers that protocol itself,
// so the app boots with no Hermes installed or running. Step 1 covers startup only: the
// requests the app makes before anyone chats. Chat routing to the Brain agent comes next.
//
// The launcher points the app here with HERMES_DESKTOP_REMOTE_URL / _REMOTE_TOKEN.
//
//   node server.mjs [--port 0] [--token <secret>]   (port 0 picks a free one; the ready line names it)

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

import { WebSocketServer } from 'ws'

import { chatRpc, initSessions, listSessions, modelInfo, modelOptions, sessionRest } from './chat.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const arg = name => {
  const i = process.argv.indexOf(`--${name}`)

  return i > 0 ? process.argv[i + 1] : undefined
}

const PORT = Number(arg('port') ?? process.env.SPQR_ENGINE_PORT ?? 0)
const TOKEN = arg('token') || process.env.SPQR_ENGINE_TOKEN || ''
const SPQR_HOME = process.env.SPQR_ENGINE_HOME || path.join(os.homedir(), '.config', 'SPQR Desktop', 'engine')
const CWD = process.env.SPQR_ENGINE_CWD || path.join(os.homedir(), 'Projects', 'SPQR')
const LOG_UNKNOWN = process.env.SPQR_ENGINE_LOG !== '0'
const REPLAY_EPOCH = randomUUID()

fs.mkdirSync(SPQR_HOME, { recursive: true })
initSessions(path.join(SPQR_HOME, 'sessions.json'))

function gitBranch(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

function fixture(name) {
  const raw = fs.readFileSync(path.join(here, 'fixtures', `${name}.json`), 'utf8')

  return JSON.parse(
    raw.replaceAll('{{SPQR_HOME}}', SPQR_HOME).replaceAll('{{CWD}}', CWD).replaceAll('{{BRANCH}}', gitBranch(CWD) || '')
  )
}

// GET routes the app calls at startup. Values come from a fresh Hermes install's answers,
// with Hermes-specific parts (updates, provider logins, gateway) turned off.
const GET = {
  '/api/health': () => fixture('health'),
  '/api/status': () => fixture('status'),
  '/api/config': () => fixture('config'),
  '/api/config/defaults': () => fixture('config_defaults'),
  '/api/cron/jobs': () => fixture('cron_jobs'),
  '/api/fs/default-cwd': () => ({ cwd: CWD, branch: gitBranch(CWD) }),
  '/api/model/info': () => modelInfo(),
  '/api/model/options': () => modelOptions(),
  '/api/profiles': () => fixture('profiles'),
  '/api/profiles/active': () => fixture('profiles_active'),
  '/api/profiles/sessions': url => {
    const sessions = listSessions(Number(url.searchParams.get('limit')) || 50)

    return { ...fixture('profiles_sessions'), sessions, total: sessions.length, profile_totals: { default: sessions.length } }
  },
  '/api/profiles/sessions/sidebar': url => {
    const base = fixture('profiles_sessions_sidebar')

    return { ...base, recents: { ...base.recents, sessions: listSessions(Number(url.searchParams.get('recents_limit')) || 50) } }
  },
  '/api/providers/oauth': () => fixture('providers_oauth'),
  '/api/tools/terminal/backends': () => fixture('tools_terminal_backends'),
  '/api/audio/voice-live/status': () => fixture('audio_voice-live_status'),
  '/api/hermes/update/check': () => fixture('hermes_update_check'),
  '/api/git/status': () => ({ ok: false, repo: false }),
  '/api/git/worktrees': () => ({ worktrees: [] })
}

const POST = {
  '/api/sessions/owner-backfill': () => fixture('sessions_owner-backfill'),
  '/api/git/review/pr-list': () => ({ prs: [] })
}

// Public probes answer without a token, like Hermes' PUBLIC_API_PATHS.
const PUBLIC = new Set(['/api/health', '/api/status'])

function authorized(req, url) {
  if (!TOKEN || PUBLIC.has(url.pathname)) {
    return true
  }

  const header = req.headers.authorization || ''
  const given = header.startsWith('Bearer ') ? header.slice(7) : req.headers['x-hermes-session-token'] || url.searchParams.get('token')

  return given === TOKEN
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

const unknownSeen = new Set()

function noteUnknown(kind) {
  if (LOG_UNKNOWN && !unknownSeen.has(kind)) {
    unknownSeen.add(kind)
    console.log(`[spqr-engine] not handled yet: ${kind}`)
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')

  if (!authorized(req, url)) {
    return send(res, 401, { detail: 'Unauthorized' })
  }

  const table = req.method === 'GET' ? GET : req.method === 'POST' ? POST : {}
  const handler = table[url.pathname]

  // Drain any body before answering.
  req.resume()

  if (handler) {
    try {
      return send(res, 200, handler(url))
    } catch (error) {
      return send(res, 500, { detail: String(error?.message || error) })
    }
  }

  if (req.method === 'GET') {
    const session = sessionRest(url.pathname)

    if (session === null) {
      return send(res, 404, { detail: 'Session not found' })
    }

    if (session) {
      return send(res, 200, session)
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/git/review/rev-parse') {
    let sha = null

    try {
      sha = execFileSync('git', ['-C', url.searchParams.get('path') || CWD, 'rev-parse', url.searchParams.get('ref') || 'HEAD'], {
        encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    } catch {
      // not a repository
    }

    return send(res, 200, { sha })
  }

  noteUnknown(`${req.method} ${url.pathname}`)
  send(res, 404, { detail: 'Not available in SPQR (needs Hermes connected)' })
})

// JSON-RPC over WebSocket. On connect, announce readiness like the Hermes gateway does.
// Requests SPQR does not implement yet get a standard "method not found" answer.
const profileEntry = () => ({
  name: 'default', path: SPQR_HOME, is_default: true, model: null, provider: null, description: '', display_name: '',
  skill_count: 0, previous_names: [], last_session: null, worker_session: null, canonical_session: null,
  ui_meta_revisions: {}, has_avatar: false
})

const RPC = {
  // SPQR's agents bring their own logins, so the app never needs Hermes' provider setup.
  'setup.status': () => ({ provider_configured: true, ready: true, free_tier_account: false, free_tier_route: false,
    other_providers: false, inference_provider: 'spqr' }),
  'setup.runtime_check': () => ({ ok: true }),
  'free_tier.status': () => ({ has_guest: false, enabled: false, available: false, notice_pending: false, model: '', label: '' }),
  'onboarding.state': () => ({ run: false, eligible: false, session_id: null, run_id: null }),
  'pet.info': () => ({ enabled: false }),
  'wake.status': () => ({ listening: false, owned_by_caller: false, owner_surface: null, phrase: '', provider: null,
    configured_surface: 'auto', input_device: { selector: null, error: null }, available: false, hint: '', enabled: false,
    audio_silent: false, capture: 'local', local_input_available: false, sample_rate: 16000, frame_length: 1280 }),
  'shared_metrics.status': () => ({ enabled: false, send: false, decided: true, reask: false }),
  'shared_metrics.startup_latency': () => ({ ok: true }),
  // SPQR sends no server-to-client requests (approvals, clarify, ...) yet.
  'client.capabilities': () => ({ server_requests: [], declines_not_shown: true }),
  'profiles.list': () => ({ profiles: [profileEntry()], bot_mode_protocol: false }),
  ping: () => ({ ok: true }),
  'projects.tree': () => ({ projects: [], active_id: null, scoped_session_ids: [] })
}

const wss = new WebSocketServer({ noServer: true })

// The app detaches from its launcher, so the engine can't follow the app's process.
// With --exit-when-idle it stops once no app window has been connected for a while
// (the app keeps its socket open while it runs).
const IDLE_EXIT_MS = process.argv.includes('--exit-when-idle') ? 90_000 : 0
let idleTimer = null

function armIdleExit() {
  if (!IDLE_EXIT_MS || wss.clients.size > 0) {
    return
  }

  clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    if (wss.clients.size === 0) {
      console.log('[spqr-engine] no app connected; exiting')
      process.exit(0)
    }
  }, IDLE_EXIT_MS)
}

armIdleExit()

const broadcast = msg => {
  const data = JSON.stringify(msg)

  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(data)
    }
  }
}

Object.assign(RPC, chatRpc({ broadcast, defaultCwd: CWD }))

wss.on('connection', ws => {
  clearTimeout(idleTimer)
  ws.on('close', armIdleExit)
  ws.send(
    JSON.stringify({
      jsonrpc: '2.0',
      method: 'event',
      params: { type: 'gateway.ready', payload: { skin: {}, change_events: true, replay_epoch: REPLAY_EPOCH } }
    })
  )

  ws.on('message', data => {
    let msg

    try {
      msg = JSON.parse(String(data))
    } catch {
      return
    }

    if (msg?.id === undefined || typeof msg.method !== 'string') {
      return
    }

    const handler = RPC[msg.method]

    if (!handler) {
      noteUnknown(`rpc ${msg.method}`)

      return ws.send(
        JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `SPQR does not handle ${msg.method} yet` } })
      )
    }

    Promise.resolve()
      .then(() => handler(msg.params || {}, ws))
      .then(
        result => ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })),
        error => ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: error?.code ?? -32603, message: String(error?.message || error) } }))
      )
  })
})

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost')

  if (url.pathname !== '/api/ws' || !authorized(req, url)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')

    return socket.destroy()
  }

  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req))
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`SPQR_ENGINE_READY port=${server.address().port}`)
})

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close()
    process.exit(0)
  })
}
