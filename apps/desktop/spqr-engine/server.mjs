#!/usr/bin/env node
// SPQR's local session and chat backend.
//
// The desktop client uses a gateway-compatible REST and JSON-RPC contract. This server
// answers it locally, so SPQR starts without Hermes Desktop. Electron imports and owns
// the server lifecycle; the command-line entrypoint below is retained for diagnostics.
// Provider-backed conversations are supported, while tools and computer access remain
// separate SPQR Bridge capabilities.
//
//   node server.mjs [--port 0] [--token <secret>]   (port 0 picks a free one; the ready line names it)

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { WebSocketServer } from 'ws'

import { chatRpc, initSessions, listSessions, modelInfo, modelOptions, sessionRest } from './chat.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

function gitBranch(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return null
  }
}

function fixture(name, SPQR_HOME, CWD) {
  const fixtureRoot =
    path.basename(here) === 'spqr-engine' ? path.join(here, 'fixtures') : path.join(here, 'spqr-engine', 'fixtures')
  const raw = fs.readFileSync(path.join(fixtureRoot, `${name}.json`), 'utf8')

  return JSON.parse(
    raw
      .replaceAll('{{SPQR_HOME}}', SPQR_HOME)
      .replaceAll('{{CWD}}', CWD)
      .replaceAll('{{BRANCH}}', gitBranch(CWD) || '')
  )
}

// GET routes the app calls at startup. Values follow upstream app defaults, with
// provider updates, logins, and external gateway state turned off in this local fixture.
const GET = (SPQR_HOME, CWD) => ({
  '/api/health': () => fixture('health', SPQR_HOME, CWD),
  '/api/status': () => fixture('status', SPQR_HOME, CWD),
  '/api/config': () => fixture('config', SPQR_HOME, CWD),
  '/api/config/defaults': () => fixture('config_defaults', SPQR_HOME, CWD),
  '/api/cron/jobs': () => fixture('cron_jobs', SPQR_HOME, CWD),
  '/api/fs/default-cwd': () => ({ cwd: CWD, branch: gitBranch(CWD) }),
  '/api/model/info': () => modelInfo(),
  '/api/model/options': () => modelOptions(),
  '/api/profiles': () => fixture('profiles', SPQR_HOME, CWD),
  '/api/profiles/active': () => fixture('profiles_active', SPQR_HOME, CWD),
  '/api/profiles/sessions': url => {
    const sessions = listSessions(Number(url.searchParams.get('limit')) || 50)

    return {
      ...fixture('profiles_sessions', SPQR_HOME, CWD),
      sessions,
      total: sessions.length,
      profile_totals: { default: sessions.length }
    }
  },
  '/api/profiles/sessions/sidebar': url => {
    const base = fixture('profiles_sessions_sidebar', SPQR_HOME, CWD)

    return {
      ...base,
      recents: { ...base.recents, sessions: listSessions(Number(url.searchParams.get('recents_limit')) || 50) }
    }
  },
  '/api/providers/oauth': () => fixture('providers_oauth', SPQR_HOME, CWD),
  '/api/tools/terminal/backends': () => fixture('tools_terminal_backends', SPQR_HOME, CWD),
  '/api/audio/voice-live/status': () => fixture('audio_voice-live_status', SPQR_HOME, CWD),
  '/api/hermes/update/check': () => fixture('hermes_update_check', SPQR_HOME, CWD),
  '/api/git/status': () => ({ ok: false, repo: false }),
  '/api/git/worktrees': () => ({ worktrees: [] })
})

const POST = (SPQR_HOME, CWD) => ({
  '/api/sessions/owner-backfill': () => fixture('sessions_owner-backfill', SPQR_HOME, CWD),
  '/api/git/review/pr-list': () => ({ prs: [] })
})

// Public probes answer without a token, like Hermes' PUBLIC_API_PATHS.
const PUBLIC = new Set(['/api/health', '/api/status'])

function authorized(req, url, token) {
  if (!token || PUBLIC.has(url.pathname)) {
    return true
  }

  const header = req.headers.authorization || ''
  const given = header.startsWith('Bearer ')
    ? header.slice(7)
    : req.headers['x-hermes-session-token'] || url.searchParams.get('token')

  return given === token
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function noteUnknown(kind, seen, enabled) {
  if (enabled && !seen.has(kind)) {
    seen.add(kind)
    console.log(`[spqr-engine] not handled yet: ${kind}`)
  }
}

export async function startSpqrEngine({
  home = process.env.SPQR_ENGINE_HOME || path.join(os.homedir(), '.config', 'SPQR Desktop', 'engine'),
  cwd = process.env.SPQR_ENGINE_CWD || path.join(os.homedir(), 'Projects', 'SPQR'),
  port = Number(process.env.SPQR_ENGINE_PORT || 0),
  token = process.env.SPQR_ENGINE_TOKEN || randomUUID() + randomUUID(),
  logUnknown = process.env.SPQR_ENGINE_LOG !== '0'
} = {}) {
  const SPQR_HOME = path.resolve(home)
  const CWD = path.resolve(cwd)
  const TOKEN = token
  const LOG_UNKNOWN = logUnknown
  const REPLAY_EPOCH = randomUUID()
  const unknownSeen = new Set()
  fs.mkdirSync(SPQR_HOME, { recursive: true })
  initSessions(path.join(SPQR_HOME, 'sessions.json'))

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')

    if (!authorized(req, url, TOKEN)) {
      return send(res, 401, { detail: 'Unauthorized' })
    }

    const table = req.method === 'GET' ? GET(SPQR_HOME, CWD) : req.method === 'POST' ? POST(SPQR_HOME, CWD) : {}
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
        sha = execFileSync(
          'git',
          ['-C', url.searchParams.get('path') || CWD, 'rev-parse', url.searchParams.get('ref') || 'HEAD'],
          {
            encoding: 'utf8',
            timeout: 2000,
            stdio: ['ignore', 'pipe', 'ignore']
          }
        ).trim()
      } catch {
        // not a repository
      }

      return send(res, 200, { sha })
    }

    noteUnknown(`${req.method} ${url.pathname}`, unknownSeen, LOG_UNKNOWN)
    send(res, 404, { detail: 'Not available in SPQR yet' })
  })

  // JSON-RPC over WebSocket. On connect, emit the readiness event expected by the client.
  // Requests SPQR does not implement yet get a standard "method not found" answer.
  const profileEntry = SPQR_HOME => ({
    name: 'default',
    path: SPQR_HOME,
    is_default: true,
    model: null,
    provider: null,
    description: '',
    display_name: '',
    skill_count: 0,
    previous_names: [],
    last_session: null,
    worker_session: null,
    canonical_session: null,
    ui_meta_revisions: {},
    has_avatar: false
  })

  const createRpc = SPQR_HOME => ({
    // SPQR's agents bring their own logins, so the app never needs Hermes' provider setup.
    'setup.status': () => ({
      provider_configured: true,
      ready: true,
      free_tier_account: false,
      free_tier_route: false,
      other_providers: false,
      inference_provider: 'spqr'
    }),
    'setup.runtime_check': () => ({ ok: true }),
    'free_tier.status': () => ({
      has_guest: false,
      enabled: false,
      available: false,
      notice_pending: false,
      model: '',
      label: ''
    }),
    'onboarding.state': () => ({ run: false, eligible: false, session_id: null, run_id: null }),
    'pet.info': () => ({ enabled: false }),
    'wake.status': () => ({
      listening: false,
      owned_by_caller: false,
      owner_surface: null,
      phrase: '',
      provider: null,
      configured_surface: 'auto',
      input_device: { selector: null, error: null },
      available: false,
      hint: '',
      enabled: false,
      audio_silent: false,
      capture: 'local',
      local_input_available: false,
      sample_rate: 16000,
      frame_length: 1280
    }),
    'shared_metrics.status': () => ({ enabled: false, send: false, decided: true, reask: false }),
    'shared_metrics.startup_latency': () => ({ ok: true }),
    // SPQR sends no server-to-client requests (approvals, clarify, ...) yet.
    'client.capabilities': () => ({ server_requests: [], declines_not_shown: true }),
    'profiles.list': () => ({ profiles: [profileEntry(SPQR_HOME)], bot_mode_protocol: false }),
    ping: () => ({ ok: true }),
    'projects.tree': () => ({ projects: [], active_id: null, scoped_session_ids: [] })
  })

  const wss = new WebSocketServer({ noServer: true })

  const broadcast = msg => {
    const data = JSON.stringify(msg)

    for (const client of wss.clients) {
      if (client.readyState === 1) {
        client.send(data)
      }
    }
  }

  const childEnv = { ...process.env, HERMES_HOME: SPQR_HOME }
  delete childEnv.SPQR_ENGINE_TOKEN
  const chat = chatRpc({ broadcast, defaultCwd: CWD, childEnv })
  const RPC = createRpc(SPQR_HOME)
  Object.assign(RPC, chat)

  wss.on('connection', ws => {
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
        noteUnknown(`rpc ${msg.method}`, unknownSeen, LOG_UNKNOWN)

        return ws.send(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32601, message: `SPQR does not handle ${msg.method} yet` }
          })
        )
      }

      Promise.resolve()
        .then(() => handler(msg.params || {}, ws))
        .then(
          result => ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })),
          error =>
            ws.send(
              JSON.stringify({
                jsonrpc: '2.0',
                id: msg.id,
                error: { code: error?.code ?? -32603, message: String(error?.message || error) }
              })
            )
        )
    })
  })

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost')

    if (url.pathname !== '/api/ws' || !authorized(req, url, TOKEN)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')

      return socket.destroy()
    }

    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req))
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('SPQR engine did not bind a TCP port')
  let closed = false
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    wsUrl: `ws://127.0.0.1:${address.port}/api/ws?token=${encodeURIComponent(TOKEN)}`,
    token: TOKEN,
    async close() {
      if (closed) return
      closed = true
      for (const client of wss.clients) client.close(1001, 'SPQR is shutting down')
      await chat.close?.()
      await new Promise(resolve => server.close(() => resolve()))
      wss.close()
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const arg = name => {
    const i = process.argv.indexOf(`--${name}`)
    return i > 0 ? process.argv[i + 1] : undefined
  }
  const engine = await startSpqrEngine({
    port: Number(arg('port') ?? process.env.SPQR_ENGINE_PORT ?? 0),
    token: arg('token') || process.env.SPQR_ENGINE_TOKEN || randomUUID() + randomUUID(),
    home: process.env.SPQR_ENGINE_HOME,
    cwd: process.env.SPQR_ENGINE_CWD
  })
  console.log(`SPQR_ENGINE_READY port=${new URL(engine.baseUrl).port}`)
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => void engine.close().finally(() => process.exit(0)))
}
