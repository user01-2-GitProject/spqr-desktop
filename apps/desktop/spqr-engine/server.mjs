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

import { isWithin, projectRefusal } from './brains/process.mjs'
import { chatRpc, initSessions, listSessions, modelInfo, modelOptions, sessionRest } from './chat.mjs'
import { forgetHistories } from './history.mjs'
import { createProjectStore } from './projects.mjs'
import { projectRunner } from './running.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

const logForget = error => console.error(`[spqr-engine] could not remove an undo copy: ${error?.message || error}`)

const GIT_TIMEOUT_MS = 5000
const GIT_MAX_OUTPUT = 1024 * 1024
const GIT_GLOBAL_ARGS = ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null']

function gitExec(dir, args) {
  return execFileSync('git', [...GIT_GLOBAL_ARGS, '-C', dir, ...args], {
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_OUTPUT,
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' }
  })
}

function gitFilterOverrides(dir) {
  let out
  try {
    out = gitExec(dir, ['config', '--includes', '--name-only', '-z', '--get-regexp', '^filter\\.'])
  } catch (error) {
    if (error?.status === 1) return []
    return null
  }
  const drivers = new Set()
  for (const key of out.split('\0')) {
    const match = /^filter\.(.*)\.(?:clean|smudge|process)$/.exec(key)
    if (!match) continue
    const driver = match[1]
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(driver)) return null
    drivers.add(driver)
  }
  const overrides = []
  for (const driver of drivers) {
    const prefix = `filter.${driver}`
    overrides.push(
      '-c', `${prefix}.clean=cat`,
      '-c', `${prefix}.smudge=cat`,
      '-c', `${prefix}.process=`,
      '-c', `${prefix}.required=false`
    )
  }
  return overrides
}

function git(dir, args) {
  const overrides = gitFilterOverrides(dir)
  if (!overrides) throw new Error('Unsupported git filter configuration')
  return gitExec(dir, [...overrides, ...args])
}

function gitBranch(dir) {
  try {
    return git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()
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
  if (Array.isArray(value)) return value.some(hasUnsafeKey)
  if (!isPlainObject(value)) return false
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true
    if (hasUnsafeKey(value[key])) return true
  }
  return false
}

function validGitRef(ref) {
  if (typeof ref !== 'string' || !ref) return false
  if (ref.startsWith('-')) return false
  return !/[\s\p{Cc}]/u.test(ref)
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

function loadConfig(file) {
  const saved = readJsonFile(file)
  if (saved.missing) return {}
  if (saved.corrupt || !isPlainObject(saved.value) || hasUnsafeKey(saved.value)) {
    try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`) } catch {}
    return {}
  }
  return saved.value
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

function realDirectory(value) {
  if (typeof value !== 'string' || !value || !path.isAbsolute(value)) return null
  let real
  try {
    real = fs.realpathSync(value)
  } catch {
    return null
  }
  try {
    if (!fs.statSync(real).isDirectory()) return null
  } catch {
    return null
  }
  return real
}

function realOrResolved(value) {
  if (typeof value !== 'string' || !value) return null
  const resolved = path.resolve(value)
  try {
    return fs.realpathSync(resolved)
  } catch {
    return resolved
  }
}

function knownProjectDirs(projects) {
  const dirs = new Set()
  for (const p of projects.list().projects) {
    for (const f of p.folders || []) {
      const dir = realDirectory(f.path)
      if (dir) dirs.add(dir)
    }
  }
  return dirs
}

function resolveKnownDir(dir, known) {
  const resolved = realDirectory(dir)
  if (!resolved) return null
  for (const root of known) {
    const real = realDirectory(root)
    if (!real) continue
    const prefix = real.endsWith(path.sep) ? real : real + path.sep
    if (resolved === real || resolved.startsWith(prefix)) return resolved
  }
  return null
}

function gitRepoInfo(dir) {
  try {
    const inside = git(dir, ['rev-parse', '--is-inside-work-tree']).trim()
    if (inside !== 'true') return { isGit: false, branch: null }
    const branch = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()
    return { isGit: true, branch: branch || null }
  } catch {
    return { isGit: false, branch: null }
  }
}

function gitStatusFor(dir) {
  const info = gitRepoInfo(dir)
  if (!info.isGit) return { ok: false, repo: false }
  try {
    const status = git(dir, ['status', '--porcelain', '--ignore-submodules=dirty'])
    const dirty = status.trim().length > 0
    return { ok: true, repo: true, branch: info.branch, dirty, clean: !dirty }
  } catch {
    return { ok: false, repo: false }
  }
}

function gitWorktreesFor(dir) {
  try {
    const out = git(dir, ['worktree', 'list', '--porcelain'])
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

function normalizePreviewLimit(value) {
  if (value === undefined || value === null || value === '') return 3
  const n = Number(value)
  if (!Number.isFinite(n)) return 3
  return Math.min(2000, Math.max(1, Math.trunc(n)))
}

const NO_PROJECT_ID = '__no_project__'

function buildProjectTree(projects, sessions, previewLimit = 3) {
  const payload = projects.list()
  const limit = normalizePreviewLimit(previewLimit)
  const byFolder = new Map()
  const outside = []
  for (const session of sessions) {
    const folder = projects.resolvePathForChat(session.cwd)?.folder.path
    if (!folder) outside.push(session)
    else if (byFolder.has(folder)) byFolder.get(folder).push(session)
    else byFolder.set(folder, [session])
  }
  const node = (fields, repos) => {
    const chats = repos
      .flatMap(repo => repo.groups.flatMap(group => group.sessions))
      .sort((a, b) => (b.last_active || 0) - (a.last_active || 0))
    return {
      ...fields,
      isAuto: false,
      repos,
      sessionCount: chats.length,
      previewSessions: chats.slice(0, limit),
      sessionIds: chats.map(s => s.id),
      lastActive: chats[0]?.last_active || 0
    }
  }
  const items = payload.projects.map(project => {
    const repos = project.folders.map(folder => {
      const folderPath = folder.path
      const groupsMap = new Map()
      for (const session of byFolder.get(folderPath) || []) {
        const cwd = realOrResolved(session.cwd)
        if (!groupsMap.has(cwd)) {
          const isMain = cwd === folderPath
          const info = gitRepoInfo(cwd)
          groupsMap.set(cwd, {
            id: `g:${project.id}:${folderPath}:${cwd}`,
            label: (isMain && info.isGit && (info.branch || 'main')) || path.basename(cwd) || cwd,
            path: cwd,
            sessions: [],
            isMain,
            isHome: isMain,
            isGit: info.isGit,
            mode: 'workspace',
            sourceId: project.id
          })
        }
        groupsMap.get(cwd).sessions.push(session)
      }
      const groups = [...groupsMap.values()]
      return {
        id: `r:${project.id}:${folderPath}`,
        label: folder.label || path.basename(folderPath) || folderPath,
        path: folderPath,
        groups,
        sessionCount: groups.reduce((n, g) => n + g.sessions.length, 0)
      }
    })
    const { id, name: label, primary_path, color, icon, archived, unusable } = project
    return node({ id, label, path: primary_path, color, icon, archived, unusable }, repos)
  })
  const scoped = items.flatMap(item => item.sessionIds)
  if (outside.length) {
    const lane = { id: NO_PROJECT_ID, label: 'Home', path: null }
    const repo = { ...lane, groups: [{ ...lane, sessions: outside }], sessionCount: outside.length }
    items.push(node({ ...lane, isNoProject: true }, [repo]))
  }
  return { projects: items, active_id: payload.active_id, scoped_session_ids: scoped }
}

function projectSessionsPayload(projects, projectId, sessions) {
  const tree = buildProjectTree(projects, sessions)
  const project = tree.projects.find(p => p.id === projectId) || null
  return { project }
}

// One form field per default setting, as Hermes builds its own.
function configFields(config, parents = []) {
  return Object.assign({}, ...Object.entries(config).map(([key, value]) => {
    const route = [...parents, key]
    if (key === '_config_version') return {}
    if (isPlainObject(value)) return configFields(value, route)
    const type = Array.isArray(value) ? 'list' : ['boolean', 'number'].includes(typeof value) ? typeof value : 'string'
    return { [route.join('.')]: { type, category: parents[0] ?? 'general' } }
  }))
}

// GET routes the app calls at startup. Values follow upstream app defaults, with
// provider updates, logins, and external gateway state turned off in this local fixture.
const GET = (SPQR_HOME, CWD, configState, projectsState, sessionsProvider) => ({
  '/api/health': () => fixture('health', SPQR_HOME, CWD),
  '/api/status': () => fixture('status', SPQR_HOME, CWD),
  '/api/config': url =>
    url.searchParams.get('include_defaults') === 'false' ? configState.saved() : configState.current(),
  '/api/config/defaults': () => structuredClone(configState.defaults),
  '/api/config/schema': () => ({ fields: configFields(configState.defaults) }),
  '/api/cron/jobs': () => fixture('cron_jobs', SPQR_HOME, CWD),
  '/api/fs/default-cwd': () => ({ cwd: CWD, branch: gitBranch(CWD) }),
  '/api/model/info': () => modelInfo(),
  '/api/model/options': () => modelOptions(),
  '/api/profiles': () => fixture('profiles', SPQR_HOME, CWD),
  '/api/profiles/active': () => fixture('profiles_active', SPQR_HOME, CWD),
  '/api/profiles/sessions': url => {
    const archivedOnly = url.searchParams.get('archived') === 'only'
    const sessions = archivedOnly ? [] : sessionsProvider(Number(url.searchParams.get('limit')) || 50)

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
    const known = knownProjectDirs(projectsState)
    const cwdReal = realDirectory(CWD)
    if (cwdReal) known.add(cwdReal)
    const dir = resolveKnownDir(url.searchParams.get('path') || CWD, known)
    if (!dir) return { ok: false, repo: false }
    return gitStatusFor(dir)
  },
  '/api/git/worktrees': url => {
    const known = knownProjectDirs(projectsState)
    const cwdReal = realDirectory(CWD)
    if (cwdReal) known.add(cwdReal)
    const dir = resolveKnownDir(url.searchParams.get('path') || CWD, known)
    if (!dir) return { worktrees: [] }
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

  const projects = createProjectStore(path.join(SPQR_HOME, 'projects.json'), dir => projectRefusal(dir, SPQR_HOME))
  const inProject = folder => Boolean(projects.resolvePathForChat(folder))
  const chatFolders = new Set(listSessions(Infinity).map(s => fs.existsSync(s.cwd) ? fs.realpathSync(s.cwd) : s.cwd))
  void forgetHistories(folder => inProject(folder) || chatFolders.has(folder)).catch(logForget)
  const configFile = path.join(SPQR_HOME, 'config.json')
  const defaults = fixture('config_defaults', SPQR_HOME, CWD)
  let config = loadConfig(configFile)
  const configState = {
    defaults,
    saved: () => config,
    current: () => deepMerge(structuredClone(defaults), config),
    patch(patch) {
      config = deepMerge(config, patch)
      saveConfig(configFile, config)
      return configState.current()
    }
  }

  // Rename and delete from the sidebar. The app asks for a snapshot first; the wording of that 404
  // is how it learns that this backend does not use them.
  async function changeSavedChat(req, res, [, encoded, snapshot]) {
    if (snapshot) {
      req.resume()
      return send(res, 404, { detail: 'No such API endpoint' })
    }

    try {
      const session_id = decodeURIComponent(encoded)
      const raw = await readBody(req, 16 * 1024)

      if (req.method === 'DELETE') {
        await chat['session.delete']({ session_id })
        return send(res, 200, { ok: true })
      }

      const body = JSON.parse(raw)

      if (!isPlainObject(body) || typeof body.title !== 'string') {
        return send(res, 400, { detail: 'SPQR can rename a chat, but not archive, pin or mark it' })
      }

      return send(res, 200, { ok: true, title: chat['session.title']({ session_id, title: body.title }).title })
    } catch (error) {
      if (error?.status === 413) return send(res, 413, { detail: 'Request is too large' })
      if (error instanceof SyntaxError || error instanceof URIError) return send(res, 400, { detail: 'Invalid request' })
      if (/unknown session/.test(error?.message)) return send(res, 404, { detail: 'Session not found' })
      return send(res, 500, { detail: String(error?.message || error) })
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
        const saved = configState.patch(next)
        return send(res, 200, { ok: true, config: saved })
      } catch (error) {
        if (error?.status === 413) return send(res, 413, { detail: 'Config is too large' })
        if (error instanceof SyntaxError) return send(res, 400, { detail: 'Invalid JSON' })
        return send(res, 500, { detail: String(error?.message || error) })
      }
    }

    const savedChat = url.pathname.match(/^\/api\/sessions\/([^/]+)(\/mutation-snapshot)?$/)

    if (savedChat && (req.method === 'PATCH' || req.method === 'DELETE' || savedChat[2])) {
      return changeSavedChat(req, res, savedChat)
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
      const known = knownProjectDirs(projects)
      const cwdReal = realDirectory(CWD)
      if (cwdReal) known.add(cwdReal)
      const dir = resolveKnownDir(url.searchParams.get('path') || CWD, known)
      const ref = url.searchParams.get('ref') || 'HEAD'
      if (dir && validGitRef(ref)) {
        try {
          const out = git(dir, ['rev-parse', '--verify', '--end-of-options', ref]).trim()
          if (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(out)) sha = out
        } catch {
          // not a repository
        }
      }

      return send(res, 200, { sha })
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
  const chat = chatRpc({
    broadcast,
    defaultCwd: CWD,
    getDefaultCwd: () => projects.activeProject()?.primary_path,
    childEnv
  })
  const RPC = createRpc(SPQR_HOME)
  Object.assign(RPC, chat)

  const asObject = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})

  const runner = projectRunner({
    home: SPQR_HOME,
    onChange: run =>
      broadcast({ jsonrpc: '2.0', method: 'event', params: { type: 'spqr.run', session_id: '', payload: { run } } })
  })

  RPC['spqr.run'] = () => ({ run: runner.state() })

  RPC['spqr.run.start'] = async params => {
    const { project } = await chat['spqr.preview'](params)

    if (!project) throw new Error('Open a project folder first')

    return { run: await runner.start(project) }
  }

  RPC['spqr.run.stop'] = async () => {
    await runner.stop()

    return { run: null }
  }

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
    const folders = projects.list().projects.find(project => project.id === p.id)?.folders ?? []
    const result = projects.delete(p.id)
    void forgetHistories(dir => inProject(dir) || !folders.some(f => isWithin(dir, f.path))).catch(logForget)
    return result
  }

  RPC['projects.set_active'] = params => {
    const p = asObject(params)
    const id = p.id === null || p.id === undefined || p.id === '' ? null : p.id
    return projects.setActive(id)
  }

  RPC['projects.for_cwd'] = params => projects.ownerOf(asObject(params).cwd)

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

  RPC['projects.tree'] = params => buildProjectTree(projects, listSessions(500), asObject(params).preview_limit)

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
    runningPage: runner.page,
    async close() {
      if (closed) return
      closed = true
      for (const client of wss.clients) client.close(1001, 'SPQR is shutting down')
      await runner.stop()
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
