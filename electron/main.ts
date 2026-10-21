/**
 * Electron main process.
 *
 * Owns exactly one job the renderer can't do: run (or locate) a Hermes backend.
 *
 *   Local mode  — spawn `hermes serve --host 127.0.0.1 --port 0`, wait for the
 *                 `HERMES_BACKEND_READY port=N` line on stdout, then read the
 *                 session token the server actually serves (it is injected into
 *                 its index.html as window.__HERMES_SESSION_TOKEN__).
 *   Remote mode — HERMES_REMOTE_URL + HERMES_REMOTE_TOKEN env vars point at an
 *                 already-running `hermes serve` / dashboard.
 *
 * The renderer gets { baseUrl, wsUrl, token } over IPC and talks to the backend
 * directly: REST with the `X-Hermes-Session-Token` header, JSON-RPC over
 * `/api/ws?token=…`.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import path from 'node:path'

import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'

export interface BackendConnection {
  mode: 'local' | 'remote'
  baseUrl: string
  wsUrl: string
  token: string
}

const READY_RE = /(?<!\w)HERMES_(?:BACKEND|DASHBOARD)_READY port=(\d+)/
const PORT_TIMEOUT_MS = 120_000

let child: ChildProcess | null = null
let connection: Promise<BackendConnection> | null = null
let logTail = ''

function hermesCommand(): string {
  return process.env.HERMES_BIN || 'hermes'
}

function wsUrlFor(baseUrl: string, token: string): string {
  const u = new URL(baseUrl)
  const scheme = u.protocol === 'https:' ? 'wss' : 'ws'
  const prefix = u.pathname.replace(/\/+$/, '')

  return `${scheme}://${u.host}${prefix}/api/ws?token=${encodeURIComponent(token)}`
}

async function servedToken(baseUrl: string, fallback: string): Promise<string> {
  try {
    const html = await (await fetch(`${baseUrl.replace(/\/+$/, '')}/`, { signal: AbortSignal.timeout(5000) })).text()
    const m = /window\.__HERMES_SESSION_TOKEN__\s*=\s*("(?:\\.|[^"\\])*")/.exec(html)

    return m ? JSON.parse(m[1]) : fallback
  } catch {
    return fallback
  }
}

function spawnLocalBackend(): Promise<BackendConnection> {
  const token = randomBytes(24).toString('hex')
  const args = ['serve', '--host', '127.0.0.1', '--port', '0']

  if (process.env.HERMES_PROFILE) {
    args.unshift('--profile', process.env.HERMES_PROFILE)
  }

  const proc = spawn(hermesCommand(), args, {
    env: { ...process.env, HERMES_DASHBOARD_SESSION_TOKEN: token },
    stdio: ['ignore', 'pipe', 'pipe']
  })

  child = proc
  logTail = ''

  return new Promise((resolve, reject) => {
    let buf = ''

    const timer = setTimeout(() => fail(new Error(`Timed out waiting for "hermes serve" to announce its port.\n${logTail}`)), PORT_TIMEOUT_MS)

    function fail(err: Error) {
      clearTimeout(timer)
      reject(err)
    }

    const onOut = async (chunk: Buffer) => {
      const text = chunk.toString()
      buf += text
      logTail = (logTail + text).slice(-4000)
      const m = READY_RE.exec(buf)

      if (m) {
        clearTimeout(timer)
        proc.stdout?.off('data', onOut)
        const baseUrl = `http://127.0.0.1:${m[1]}`
        const tok = await servedToken(baseUrl, token)
        resolve({ mode: 'local', baseUrl, wsUrl: wsUrlFor(baseUrl, tok), token: tok })
      }
    }

    proc.stdout?.on('data', onOut)
    proc.stderr?.on('data', (c: Buffer) => { logTail = (logTail + c.toString()).slice(-4000) })
    proc.on('error', err => fail(new Error(`Could not start "${hermesCommand()}": ${err.message}. Is Hermes Agent installed and on PATH? (override with HERMES_BIN)`)))
    proc.on('exit', code => {
      if (child === proc) {
        child = null
        connection = null
      }

      fail(new Error(`"hermes serve" exited with code ${code}.\n${logTail}`))
    })
  })
}

async function resolveConnection(): Promise<BackendConnection> {
  const remote = process.env.HERMES_REMOTE_URL

  if (remote) {
    const baseUrl = remote.replace(/\/+$/, '')
    const token = await servedToken(baseUrl, process.env.HERMES_REMOTE_TOKEN || '')

    return { mode: 'remote', baseUrl, wsUrl: wsUrlFor(baseUrl, token), token }
  }

  return spawnLocalBackend()
}

function getConnection(): Promise<BackendConnection> {
  connection ??= resolveConnection().catch(err => {
    connection = null
    throw err
  })

  return connection
}

function stopBackend() {
  if (child && !child.killed) {
    child.kill('SIGTERM')
  }

  child = null
  connection = null
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    title: 'SPQR',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false
    }
  })

  // Never let guest content open windows on its own; route http(s) to the OS browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) {
      void shell.openExternal(url)
    }

    return { action: 'deny' }
  })

  const devUrl = process.env.HERMES_BASE_DEV_URL

  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }
}

// ── IPC surface (mirrored by electron/preload.ts → window.hermesDesktop) ──

ipcMain.handle('hermes:connection', async () => {
  try {
    return { ok: true, connection: await getConnection() }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
})

ipcMain.handle('hermes:restartBackend', async () => {
  stopBackend()

  try {
    return { ok: true, connection: await getConnection() }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
})

ipcMain.handle('hermes:backendLog', () => logTail)

ipcMain.handle('hermes:pickFiles', async (_e, opts: { images?: boolean } = {}) => {
  const res = await dialog.showOpenDialog({
    properties: ['openFile', 'multiSelections'],
    filters: opts.images ? [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }] : undefined
  })

  return res.canceled ? [] : res.filePaths
})

ipcMain.handle('hermes:pickDirectory', async () => {
  const res = await dialog.showOpenDialog({ properties: ['openDirectory'] })

  return res.canceled ? null : res.filePaths[0]
})

ipcMain.handle('hermes:openExternal', (_e, url: string) => {
  if (/^https?:/i.test(url)) {
    return shell.openExternal(url)
  }
})

ipcMain.handle('hermes:appInfo', () => ({ version: app.getVersion(), platform: process.platform }))

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', stopBackend)

// Ctrl+C / kill on the dev process: quit cleanly so the backend child goes too.
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => app.quit())
}

process.on('exit', stopBackend)
