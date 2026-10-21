/**
 * JSON-RPC 2.0 client for the Hermes `tui_gateway` WebSocket (`/api/ws`).
 *
 * Wire shapes (verified against hermes serve 0.22):
 *   client → server   {jsonrpc, id, method, params}            e.g. session.create, prompt.submit
 *   server → client   {jsonrpc, id, result | error}            response
 *   server → client   {jsonrpc, method: 'event', params: {type, session_id?, payload}}
 *   server → client   {jsonrpc, id, method: 'approval'|'clarify'|'sudo'|'secret'|…, params}
 *                     a server *request*; answer with {jsonrpc, id, result}
 *
 * The full method list lives in the agent repo:
 *   apps/shared/src/gateway-contract.openrpc.json  (257 methods)
 */

export interface RpcError {
  code: number
  message: string
  data?: unknown
}

export class GatewayRpcError extends Error {
  constructor(
    readonly method: string,
    readonly rpc: RpcError
  ) {
    super(rpc.message)
  }
}

export interface GatewayEvent<P = any> {
  type: string
  session_id?: string
  seq?: number
  payload?: P
  [key: string]: unknown
}

export interface ServerRequest<P = any> {
  id: string | number
  method: string
  params: P
  respond(result: unknown): void
  reject(message: string): void
}

export type ConnectionState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed'

type Pending = { resolve(v: unknown): void; reject(e: Error): void; timer?: ReturnType<typeof setTimeout>; method: string }

const DEFAULT_TIMEOUT_MS = 30_000

export class Gateway {
  private ws: WebSocket | null = null
  private nextId = 0
  private pending = new Map<number, Pending>()
  private eventHandlers = new Set<(e: GatewayEvent) => void>()
  private requestHandlers = new Set<(r: ServerRequest) => boolean | void>()
  private stateHandlers = new Set<(s: ConnectionState) => void>()
  private attempts = 0
  private closedByUser = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  state: ConnectionState = 'idle'

  /** `getUrl` is called on every dial so callers can mint fresh tickets/tokens. */
  constructor(private readonly getUrl: () => Promise<string>) {}

  connect(): Promise<void> {
    this.closedByUser = false

    return this.dial()
  }

  close() {
    this.closedByUser = true

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
    }

    this.ws?.close()
    this.setState('closed')
  }

  /** Call a gateway method. `timeoutMs <= 0` disables the deadline. */
  request<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    const ws = this.ws

    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Hermes gateway is not connected'))
    }

    const id = ++this.nextId

    return new Promise<T>((resolve, reject) => {
      const entry: Pending = { resolve: resolve as (v: unknown) => void, reject, method }

      if (timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new Error(`${method} timed out`))
        }, timeoutMs)
      }

      this.pending.set(id, entry)
      ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    })
  }

  onEvent(fn: (e: GatewayEvent) => void) {
    this.eventHandlers.add(fn)

    return () => void this.eventHandlers.delete(fn)
  }

  /** Return `true` from the handler to claim the request. Unclaimed requests are rejected. */
  onRequest(fn: (r: ServerRequest) => boolean | void) {
    this.requestHandlers.add(fn)

    return () => void this.requestHandlers.delete(fn)
  }

  onState(fn: (s: ConnectionState) => void) {
    this.stateHandlers.add(fn)

    return () => void this.stateHandlers.delete(fn)
  }

  // ── internals ──

  private setState(s: ConnectionState) {
    this.state = s
    this.stateHandlers.forEach(fn => fn(s))
  }

  private async dial(): Promise<void> {
    this.setState(this.attempts ? 'reconnecting' : 'connecting')
    const url = await this.getUrl()

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url)
      this.ws = ws
      let opened = false

      ws.onopen = () => {
        opened = true
        this.attempts = 0
        this.setState('open')
        resolve()
      }

      ws.onmessage = ev => this.handle(String(ev.data))

      ws.onclose = () => {
        for (const [id, p] of this.pending) {
          clearTimeout(p.timer)
          p.reject(new Error(`${p.method}: connection closed`))
          this.pending.delete(id)
        }

        if (!opened) {
          reject(new Error('Could not open the Hermes gateway WebSocket'))
        }

        if (!this.closedByUser) {
          this.scheduleReconnect()
        }
      }
    })
  }

  private scheduleReconnect() {
    this.attempts++
    const delay = Math.min(15_000, 500 * 2 ** Math.min(this.attempts, 5))
    this.setState('reconnecting')
    this.reconnectTimer = setTimeout(() => this.dial().catch(() => undefined), delay)
  }

  private handle(raw: string) {
    let msg: any

    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }

    // Response to one of our calls.
    if (msg.id != null && !msg.method) {
      const p = this.pending.get(msg.id)

      if (!p) {
        return
      }

      this.pending.delete(msg.id)
      clearTimeout(p.timer)

      if (msg.error) {
        p.reject(new GatewayRpcError(p.method, msg.error))
      } else {
        p.resolve(msg.result)
      }

      return
    }

    // Notification: an event.
    if (msg.method === 'event' && msg.params) {
      this.eventHandlers.forEach(fn => fn(msg.params as GatewayEvent))

      return
    }

    // Server → client request (approval, clarify, sudo, secret, …).
    if (msg.method && msg.id != null) {
      let settled = false

      const reply = (body: object) => {
        if (settled) {
          return
        }

        settled = true
        this.ws?.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...body }))
      }

      const req: ServerRequest = {
        id: msg.id,
        method: msg.method,
        params: msg.params ?? {},
        respond: result => reply({ result }),
        reject: message => reply({ error: { code: -32000, message } })
      }

      for (const fn of this.requestHandlers) {
        if (fn(req) === true) {
          return
        }
      }

      req.reject(`This client does not handle "${msg.method}"`)
    }
  }
}
