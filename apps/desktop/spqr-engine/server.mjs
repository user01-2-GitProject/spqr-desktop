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
import { createProjectStore } from './projects.mjs'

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

const MAX_CONFIG_BYTES = 1024 * 1024
const CONFIG_FILE_MODE = 0o600

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function hasUnsafeKey(value) {
  if (!isPlainObject(value)) return false
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true
    if (hasUnsafeKey(value[key])) return true
  }
  return false
}

function deepMerge(base, patch) {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch
  const out = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    out[key] = isPlainObject(value) && isPlainObject(base[key]) ? deepMerge(base[key], value) : value
  }
  return out
}

function readJsonFile(file) {
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return { missing: true, value: null }
  }
  try {
    return { missing: false, value: JSON.parse(raw) }
  } catch {
    return { missing: false, corrupt: true, value: null }
  }
}

function loadConfig(file, defaults) {
  const saved = readJsonFile(file)
  if (saved.missing) return structuredClone(defaults)
  if (saved.corrupt || !isPlainObject(saved.value) || hasUnsafeKey(saved.value)) {
    try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`) } catch {}
    return structuredClone(defaults)
  }
  return deepMerge(structuredClone(defaults), saved.value)
}

function saveConfig(file, config) {
  const tmp = `${file}.tmp-${process.pid}`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(tmp, JSON.stringify(config), { mode: CONFIG_FILE_MODE })
  fs.renameSync(tmp, file)
}

async function readBody(req, maxBytes = MAX_CONFIG_BYTES) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > maxBytes) {
      const err = new Error('Request body too large')
      err.status = 413
      throw err
    }
    chunks.push(chunk)
  }
  if (chunks.length === 0) return ''
  return Buffer.concat(chunks).toString('utf8')
}

function cleanFolderInput(folder) {
  const obj = isPlainObject(folder) ? folder : null
  const raw = obj ? obj.path : folder
  if (typeof raw !== 'string') return null
  return raw
}

function normalizeFolders(params) {
  const folders = []
  if (Array.isArray(params.folders)) {
    for (const f of params.folders) {
      const p = cleanFolderInput(f)
      if (p) folders.push(p)
    }
  }
  if (folders.length === 0) {
    const primary = params.primary_path ?? params.primaryPath ?? params.path
    if (typeof primary === 'string' && primary) folders.push(primary)
  }
  return folders
}

function knownProjectDirs(projects) {
  const dirs = new Set()
  for (const p of projects.list().projects) {
    for (const f of p.folders || []) {
      if (typeof f.path === 'string' && f.path) dirs.add(path.resolve(f.path))
    }
  }
  return dirs
}

function isKnownDir(dir, known) {
  const resolved = path.resolve(dir)
  if (known.has(resolved)) return true
  for (const k of known) {
    if (resolved === k || resolved.startsWith(k + path.sep)) return true
  }
  return false
}

function gitStatusFor(dir) {
  try {
    const inside = execFileSync('git', ['-C', dir, 'rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    if (inside !== 'true') return { ok: false, repo: false }
    const branch = execFileSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    const status = execFileSync('git', ['-C', dir, 'status', '--porcelain'], {
      encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore']
    })
    const dirty = status.trim().length > 0
    return { ok: true, repo: true, branch, dirty, clean: !dirty }
  } catch {
    return { ok: false, repo: false }
  }
}

function gitWorktreesFor(dir) {
  try {
    const out = execFileSync('git', ['-C', dir, 'worktree', 'list', '--porcelain'], {
      encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore']
    })
    const worktrees = []
    let current = null
    for (const line of out.split(/\n/)) {
      if (line.startsWith('worktree ')) {
        if (current) worktrees.push(current)
        current = { path: line.slice('worktree '.length).trim(), branch: null, detached: false, isMain: worktrees.length === 0, locked: false }
      } else if (line.startsWith('branch ') && current) {
        const ref = line.slice('branch '.length).trim()
        current.branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref
      } else if (line === 'detached' && current) {
        current.detached = true
      } else if (line === '' && current) {
        worktrees.push(current)
        current = null
      }
    }
    if (current) worktrees.push(current)
    return { worktrees }
  } catch {
    return { worktrees: [] }
  }
}

function buildProjectTree(projects, sessions) {
  const payload = projects.list()
  const items = payload.projects.map(project => {
    const folders = project.folders || []
    const repos = folders.map(folder => {
      const groupsMap = new Map()
      for (const session of sessions) {
        const cwd = typeof session.cwd === 'string' ? path.resolve(session.cwd) : ''
        if (!cwd) continue
        if (cwd !== folder.path && !cwd.startsWith(folder.path + path.sep)) continue
        const key = cwd
        if (!groupsMap.has(key)) {
          groupsMap.set(key, {
            id: `g:${project.id}:${folder.path}:${cwd}`,
            label: path.basename(cwd) || cwd,
            path: cwd,
            sessions: [],
            isMain: cwd === folder.path,
            isHome: cwd === folder.path,
            isGit: true,
            mode: 'workspace',
            sourceId: project.id
          })
        }
        groupsMap.get(key).sessions.push(session)
      }
      const groups = [...groupsMap.values()]
      return {
        id: `r:${project.id}:${folder.path}`,
        label: folder.label || path.basename(folder.path) || folder.path,
        path: folder.path,
        groups,
        sessionCount: groups.reduce((n, g) => n + g.sessions.length, 0)
      }
    })
    const previewSessions = []
    const seen = new Set()
    for (const repo of repos) {
      for (const group of repo.groups) {
        for (const s of group.sessions) {
          if (seen.has(s.id)) continue
          seen.add(s.id)
          previewSessions.push(s)
        }
      }
    }
    previewSessions.sort((a, b) => (b.last_active || 0) - (a.last_active || 0))
    return {
      id: project.id,
      label: project.name,
      path: project.primary_path,
      color: project.color,
      icon: project.icon,
      archived: project.archived,
      isAuto: false,
      repos,
      sessionCount: repos.reduce((n, r) => n + r.sessionCount, 0),
      previewSessions: previewSessions.slice(0, 3),
      sessionIds: previewSessions.map(s => s.id),
      lastActive: previewSessions[0]?.last_active || 0
    }
  })
  return { projects: items, active_id: payload.active_id, scoped_session_ids: [] }
}

function projectSessionsPayload(projects, projectId, sessions) {
  const tree = buildProjectTree(projects, sessions)
  const project = tree.projects.find(p => p.id === projectId) || null
  return { project }
}

// GET routes the app calls at startup. Values follow upstream app defaults, with
// provider updates, logins, and external gateway state turned off in this local fixture.
const GET = (SPQR_HOME, CWD, configState, projectsState, sessionsProvider) => ({
  '/api/health': () => fixture('health', SPQR_HOME, CWD),
  '/api/status': () => fixture('status', SPQR_HOME, CWD),
  '/api/config': () => configState.current(),
  '/api/config/defaults': () => structuredClone(configState.defaults),
  '/api/cron/jobs': () => fixture('cron_jobs', SPQR_HOME, CWD),
  '/api/fs/default-cwd': () => ({ cwd: CWD, branch: gitBranch(CWD) }),
  '/api/model/info': () => modelInfo(),
  '/api/model/options': () => modelOptions(),
  '/api/profiles': () => fixture('profiles', SPQR_HOME, CWD),
  '/api/profiles/active': () => fixture('profiles_active', SPQR_HOME, CWD),
  '/api/profiles/sessions': url => {
    const sessions = sessionsProvider(Number(url.searchParams.get('limit')) || 50)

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
      recents: { ...base.recents, sessions: sessionsProvider(Number(url.searchParams.get('recents_limit')) || 50) }
    }
  },
  '/api/providers/oauth': () => fixture('providers_oauth', SPQR_HOME, CWD),
  '/api/tools/terminal/backends': () => fixture('tools_terminal_backends', SPQR_HOME, CWD),
  '/api/audio/voice-live/status': () => fixture('audio_voice-live_status', SPQR_HOME, CWD),
  '/api/hermes/update/check': () => fixture('hermes_update_check', SPQR_HOME, CWD),
  '/api/git/status': url => {
    const dir = url.searchParams.get('path') || CWD
    const known = knownProjectDirs(projectsState)
    known.add(path.resolve(CWD))
    if (!isKnownDir(dir, known)) return { ok: false, repo: false }
    return gitStatusFor(dir)
  },
  '/api/git/worktrees': url => {
    const dir = url.searchParams.get('path') || CWD
    const known = knownProjectDirs(projectsState)
    known.add(path.resolve(CWD))
    if (!isKnownDir(dir, known)) return { worktrees: [] }
    return gitWorktreesFor(dir)
  }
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

function sendEmpty(res, status = 204) {
  res.writeHead(status, { 'cache-control': 'no-store' })
  res.end()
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

  const projects = createProjectStore(path.join(SPQR_HOME, 'projects.json'))
  const configFile = path.join(SPQR_HOME, 'config.json')
  const defaults = fixture('config_defaults', SPQR_HOME, CWD)
  let config = loadConfig(configFile, defaults)
  const configState = {
    defaults,
    current: () => config,
    replace(next) {
      config = next
      saveConfig(configFile, config)
      return config
    },
    patch(patch) {
      config = deepMerge(config, patch)
      saveConfig(configFile, config)
      return config
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')

    if (!authorized(req, url, TOKEN)) {
      req.resume()
      return send(res, 401, { detail: 'Unauthorized' })
    }

    const table = req.method === 'GET'
      ? GET(SPQR_HOME, CWD, configState, projects, limit => listSessions(limit))
      : req.method === 'POST'
        ? POST(SPQR_HOME, CWD)
        : {}

    const handler = table[url.pathname]
    if (handler) {
      req.resume()
      try {
        return send(res, 200, handler(url))
      } catch (error) {
        return send(res, 500, { detail: String(error?.message || error) })
      }
    }

    if (req.method === 'PUT' && url.pathname === '/api/config') {
      try {
        const raw = await readBody(req)
        const parsed = raw ? JSON.parse(raw) : {}
        const body = isPlainObject(parsed) ? parsed : null
        const next = body && Object.prototype.hasOwnProperty.call(body, 'config') ? body.config : parsed
        if (!isPlainObject(next) || hasUnsafeKey(next)) {
          return send(res, 400, { detail: 'Config must be a plain object' })
        }
        const saved = configState.replace(deepMerge(structuredClone(defaults), next))
        return send(res, 200, { ok: true, config: saved })
      } catch (error) {
        if (error?.status === 413) return send(res, 413, { detail: 'Config is too large' })
        if (error instanceof SyntaxError) return send(res, 400, { detail: 'Invalid JSON' })
        return send(res, 500, { detail: String(error?.message || error) })
      }
    }

    if ((req.method === 'PATCH' || req.method === 'POST') && url.pathname === '/api/config') {
      try {
        const raw = await readBody(req)
        const parsed = raw ? JSON.parse(raw) : {}
        if (!isPlainObject(parsed) || hasUnsafeKey(parsed)) {
          return send(res, 400, { detail: 'Config patch must be a plain object' })
        }
        const saved = configState.patch(parsed)
        return send(res, 200, { ok: true, config: saved })
      } catch (error) {
        if (error?.status === 413) return send(res, 413, { detail: 'Config is too large' })
        if (error instanceof SyntaxError) return send(res, 400, { detail: 'Invalid JSON' })
        return send(res, 500, { detail: String(error?.message || error) })
      }
    }

    if (req.method === 'GET') {
      const session = sessionRest(url.pathname)
      if (session === null) {
        req.resume()
        return send(res, 404, { detail: 'Session not found' })
      }
      if (session) {
        req.resume()
        return send(res, 200, session)
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/git/review/rev-parse') {
      req.resume()
      let sha = null
      const dir = url.searchParams.get('path') || CWD
      const known = knownProjectDirs(projects)
      known.add(path.resolve(CWD))
      if (isKnownDir(dir, known)) {
        try {
          sha = execFileSync(
            'git',
            ['-C', dir, 'rev-parse', url.searchParams.get('ref') || 'HEAD'],
            {
              encoding: 'utf8',
              timeout: 5000,
              stdio: ['ignore', 'pipe', 'ignore']
            }
          ).trim()
        } catch {
          // not a repository
        }
      }

      return send(res, 200, { sha })
    }

    if (req.method === 'DELETE' && url.pathname === '/api/config') {
      req.resume()
      configState.replace(structuredClone(defaults))
      return sendEmpty(res, 204)
    }

    req.resume()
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

  const asObject = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})

  RPC['projects.list'] = () => projects.list()

  RPC['projects.create'] = params => {
    const p = asObject(params)
    const project = projects.create({
      name: p.name,
      folders: normalizeFolders(p),
      primary_path: p.primary_path ?? p.primaryPath,
      slug: p.slug,
      description: p.description,
      icon: p.icon,
      color: p.color,
      board_slug: p.board_slug ?? p.boardSlug,
      use: Boolean(p.use)
    })
    return { project }
  }

  RPC['projects.update'] = params => {
    const p = asObject(params)
    if (typeof p.id !== 'string' || !p.id) throw new Error('Project id is required')
    const project = projects.update(p.id, p)
    return { project }
  }

  RPC['projects.add_folder'] = params => {
    const p = asObject(params)
    if (typeof p.id !== 'string' || !p.id) throw new Error('Project id is required')
    const project = projects.addFolder(p.id, p)
    return { project }
  }

  RPC['projects.delete'] = params => {
    const p = asObject(params)
    if (typeof p.id !== 'string' || !p.id) throw new Error('Project id is required')
    return projects.delete(p.id)
  }

  RPC['projects.set_active'] = params => {
    const p = asObject(params)
    const id = p.id === null || p.id === undefined || p.id === '' ? null : p.id
    return projects.setActive(id)
  }

  RPC['projects.project_sessions'] = params => {
    const p = asObject(params)
    const id = typeof p.project_id === 'string' ? p.project_id : typeof p.id === 'string' ? p.id : ''
    return projectSessionsPayload(projects, id, listSessions(500))
  }

  RPC['projects.discover_repos'] = params => {
    const p = asObject(params)
    // Scan not supported in SPQR engine; return empty repo list shape.
    return { repos: [], discovery_policy: p.discovery_policy ?? null }
  }

  RPC['projects.record_repos'] = () => ({ ok: true })

  RPC['projects.tree'] = () => buildProjectTree(projects, listSessions(500))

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
