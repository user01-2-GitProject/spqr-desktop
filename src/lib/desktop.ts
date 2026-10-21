/** Typed access to the preload bridge (electron/preload.ts). */

export interface BackendConnection {
  mode: 'local' | 'remote'
  baseUrl: string
  wsUrl: string
  token: string
}

export type ConnectionResult = { ok: true; connection: BackendConnection } | { ok: false; error: string }

export interface HermesDesktopBridge {
  connection(): Promise<ConnectionResult>
  restartBackend(): Promise<ConnectionResult>
  backendLog(): Promise<string>
  pickFiles(opts?: { images?: boolean }): Promise<string[]>
  pickDirectory(): Promise<string | null>
  openExternal(url: string): Promise<void>
  appInfo(): Promise<{ version: string; platform: string }>
}

declare global {
  interface Window {
    hermesDesktop?: HermesDesktopBridge
  }
}

/**
 * Outside Electron (plain `vite` in a browser) there is no bridge. Fall back to
 * VITE_HERMES_URL / VITE_HERMES_TOKEN so the UI can be developed against an
 * already-running `hermes serve`.
 */
export const desktop: HermesDesktopBridge = window.hermesDesktop ?? {
  async connection() {
    const baseUrl = (import.meta.env.VITE_HERMES_URL as string | undefined)?.replace(/\/+$/, '')
    const token = (import.meta.env.VITE_HERMES_TOKEN as string | undefined) ?? ''

    if (!baseUrl) {
      return { ok: false, error: 'No Electron bridge. Set VITE_HERMES_URL (and VITE_HERMES_TOKEN) to run in a browser.' }
    }

    const ws = baseUrl.replace(/^http/, 'ws')

    return { ok: true, connection: { mode: 'remote', baseUrl, token, wsUrl: `${ws}/api/ws?token=${encodeURIComponent(token)}` } }
  },
  restartBackend() {
    return this.connection()
  },
  async backendLog() {
    return ''
  },
  async pickFiles() {
    return []
  },
  async pickDirectory() {
    return null
  },
  async openExternal(url) {
    window.open(url, '_blank', 'noopener')
  },
  async appInfo() {
    return { version: 'web', platform: 'browser' }
  }
}
