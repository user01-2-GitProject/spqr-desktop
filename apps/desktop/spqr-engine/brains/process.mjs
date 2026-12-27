// Starting, stopping and confining agent programs.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const STOP_GRACE_MS = 2000
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function descendants(pid) {
  let children = []

  try {
    children = fs
      .readdirSync(`/proc/${pid}/task`)
      .flatMap(tid => fs.readFileSync(`/proc/${pid}/task/${tid}/children`, 'utf8').split(' '))
      .filter(Boolean)
      .map(Number)
  } catch {
    return []
  }

  return children.flatMap(child => [child, ...descendants(child)])
}

function signalQuietly(pid, name) {
  try {
    process.kill(pid, name)

    return true
  } catch {
    return false
  }
}

async function stopTree(pid) {
  const pids = new Set([-pid, pid, ...descendants(pid)])
  const deadline = Date.now() + STOP_GRACE_MS

  for (const p of pids) signalQuietly(p, 'SIGTERM')

  while (Date.now() < deadline && [...pids].some(p => signalQuietly(p, 0))) {
    await sleep(50)
  }

  for (const p of pids) signalQuietly(p, 'SIGKILL')
}

/** Spawn an agent in its own process group. Aborting `signal` ends the whole process tree. */
export function spawnAgent(bin, args, { signal, ...options }) {
  const child = spawn(bin, args, { ...options, detached: true })
  const stop = () => {
    if (child.pid) child.stopped = stopTree(child.pid)
  }

  if (signal?.aborted) stop()
  else signal?.addEventListener('abort', stop, { once: true })

  child.once('close', () => signal?.removeEventListener('abort', stop))

  return child
}

export function abortError(signal) {
  const error = new Error('The operation was aborted', { cause: signal.reason })

  error.name = 'AbortError'

  return error
}

const HIDDEN_DIRS = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.config/gcloud',
  '.config/gh',
  '.config/spqr',
  '.local/state/omarchy/agents',
  '.claude',
  '.codex',
  '.gemini',
  '.hermes',
  '.omp'
]
const HIDDEN_FILES = ['.claude.json']
const RUNTIME_DIR = `/run/user/${process.getuid?.()}`

export const isWithin = (dir, parent) => {
  const relative = path.relative(parent, dir)

  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

/**
 * The bubblewrap command that runs an agent with the disk read-only, except its own `state`
 * folders and, with `can_edit`, the project folder. Other agents' logins stay hidden.
 */
export function confined(bin, args, { cwd, access, state = [], readable = [], binds = [] }) {
  const home = os.homedir()
  const project = [access === 'can_edit' ? '--bind' : '--ro-bind', cwd, cwd]
  const dirs = HIDDEN_DIRS.map(d => path.join(home, d)).filter(d => fs.existsSync(d) && !isWithin(cwd, d))
  const files = [...HIDDEN_FILES.map(f => path.join(home, f)), '/run/docker.sock'].filter(f => fs.existsSync(f))

  for (const dir of state) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })

  return [
    'bwrap',
    [
      '--die-with-parent',
      '--new-session',
      '--unshare-pid',
      ...['--unsetenv', 'DISPLAY', '--unsetenv', 'WAYLAND_DISPLAY'],
      ...['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp'],
      ...(fs.existsSync(RUNTIME_DIR) ? ['--tmpfs', RUNTIME_DIR] : []),
      ...project,
      ...dirs.flatMap(d => ['--tmpfs', d]),
      ...files.flatMap(f => ['--ro-bind', '/dev/null', f]),
      ...state.flatMap(d => ['--bind', d, d]),
      ...readable.flatMap(f => ['--ro-bind-try', f, f]),
      ...binds.flatMap(([from, to]) => ['--bind', from, to]),
      ...([...state, ...readable].some(d => isWithin(cwd, d)) ? project : []),
      ...(access === 'can_edit' ? ['--ro-bind-try', path.join(cwd, '.git'), path.join(cwd, '.git')] : []),
      ...['--chdir', cwd, '--', bin, ...args]
    ]
  ]
}

/** A session bus that reaches only the desktop keyring, for agents that keep their login there. */
export async function keyringBus() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-bus-'))
  const socket = path.join(dir, 'bus')
  const bus = process.env.DBUS_SESSION_BUS_ADDRESS || `unix:path=${RUNTIME_DIR}/bus`
  const proxy = spawn('xdg-dbus-proxy', ['--fd=3', bus, socket, '--filter', '--talk=org.freedesktop.secrets'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe']
  })
  const gone = new Promise(resolve => proxy.once('close', resolve).once('error', resolve))
  const dispose = async () => {
    proxy.kill()
    await gone
    fs.rmSync(dir, { recursive: true, force: true })
  }

  try {
    await new Promise((resolve, reject) => {
      proxy.once('error', reject)
      proxy.once('exit', () => reject(new Error('the keyring proxy stopped')))
      proxy.stdio[3].once('data', resolve)
    })
  } catch (error) {
    await dispose()
    throw new Error(`could not reach the desktop keyring: ${error.message}`)
  }

  return {
    binds: [[socket, `${RUNTIME_DIR}/bus`]],
    env: { DBUS_SESSION_BUS_ADDRESS: `unix:path=${RUNTIME_DIR}/bus`, XDG_RUNTIME_DIR: RUNTIME_DIR },
    dispose
  }
}
