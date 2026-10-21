/**
 * Backend singletons: the JSON-RPC gateway and a REST helper.
 * `boot()` resolves the connection from the main process and opens the socket.
 */
import { desktop } from '@/lib/desktop'
import { Gateway } from '@/lib/gateway'

import { refreshSessions } from './actions'
import { handleEvent, handleServerRequest } from './events'
import { get, set } from './store'

let gw: Gateway | null = null

export function gateway(): Gateway {
  if (!gw) {
    throw new Error('Gateway not initialised')
  }

  return gw
}

/** Gateway call that automatically scopes to the selected profile. */
export function rpc<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
  const profile = get().profile
  const scoped = profile && !('profile' in params) ? { ...params, profile } : params

  return gateway().request<T>(method, scoped, timeoutMs)
}

/** REST call against the backend's FastAPI routes (e.g. /api/status). */
export async function rest<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const conn = get().connection

  if (!conn) {
    throw new Error('Not connected')
  }

  const res = await fetch(`${conn.baseUrl}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Hermes-Session-Token': conn.token, ...init.headers }
  })

  if (!res.ok) {
    throw new Error(`${res.status} ${await res.text()}`)
  }

  return res.json() as Promise<T>
}

export async function boot(restart = false) {
  set({ boot: { status: 'booting' } })
  gw?.close()

  const res = restart ? await desktop.restartBackend() : await desktop.connection()

  if (!res.ok) {
    set({ boot: { status: 'error', error: res.error } })

    return
  }

  set({ connection: res.connection })

  gw = new Gateway(async () => {
    // Re-resolve on every dial: a restarted local backend gets a new port/token.
    const again = await desktop.connection()

    if (again.ok) {
      set({ connection: again.connection })

      return again.connection.wsUrl
    }

    return res.connection.wsUrl
  })

  gw.onState(socket => set({ socket }))
  gw.onEvent(handleEvent)
  gw.onRequest(handleServerRequest)

  try {
    await gw.connect()
    set({ boot: { status: 'ready' } })
    await refreshSessions()
  } catch (err) {
    set({ boot: { status: 'error', error: err instanceof Error ? err.message : String(err) } })
  }
}
