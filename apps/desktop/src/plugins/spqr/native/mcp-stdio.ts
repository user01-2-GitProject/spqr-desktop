/** Minimal MCP client over stdio (newline-delimited JSON-RPC). Just enough for the four bridge tools. */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'

export interface SpawnSpec {
  command: string
  args: string[]
  env?: NodeJS.ProcessEnv
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }

const PROTOCOL_VERSION = '2025-06-18'
const STDERR_KEEP = 4000

export class McpStdioClient {
  private child: ChildProcessWithoutNullStreams | null = null
  private ready: Promise<void> | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  private buffer = ''
  private stderr = ''

  constructor(
    private readonly spec: SpawnSpec,
    private readonly timeoutMs = 30_000
  ) {}

  /** Last stderr lines, for showing why a slot failed to connect. */
  get lastError(): string {
    return this.stderr.trim()
  }

  async callTool(name: string, args: Record<string, unknown>, timeoutMs = this.timeoutMs): Promise<unknown> {
    await this.connect()

    const result = (await this.request('tools/call', { name, arguments: args }, timeoutMs)) as {
      content?: { type: string; text?: string }[]
      isError?: boolean
      structuredContent?: unknown
    }

    const text = result?.content?.find(part => part.type === 'text')?.text ?? ''

    if (result?.isError) {throw new Error(text || `${name} failed`)}

    if (result?.structuredContent !== undefined) {return result.structuredContent}

    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }

  close() {
    const child = this.child
    this.child = null
    this.ready = null
    this.failAll(new Error('bridge connection closed'))
    child?.kill()
  }

  private connect(): Promise<void> {
    if (!this.ready) {
      this.ready = this.start().catch(error => {
        this.close()
        throw error
      })
    }

    return this.ready
  }

  private async start() {
    const child = spawn(this.spec.command, this.spec.args, { env: this.spec.env, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child = child
    this.buffer = ''
    this.stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.onData(chunk))
    child.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-STDERR_KEEP)
    })
    child.on('error', error => this.onExit(child, error.message))
    child.on('exit', code => this.onExit(child, `bridge client exited (${code ?? 'signal'})`))
    await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'spqr-desktop', version: '0.1.0' }
    })
    this.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  }

  private onExit(child: ChildProcessWithoutNullStreams, reason: string) {
    if (this.child !== child) {return}
    this.child = null
    this.ready = null
    const detail = this.lastError.split('\n').slice(-3).join(' ')
    this.failAll(new Error(detail ? `${reason}: ${detail}` : reason))
  }

  private failAll(error: Error) {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(error)
      this.pending.delete(id)
    }
  }

  private request(method: string, params: unknown, timeoutMs = this.timeoutMs): Promise<unknown> {
    const id = this.nextId++

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} timed out`))
      }, timeoutMs)

      this.pending.set(id, { resolve, reject, timer })

      try {
        this.send({ jsonrpc: '2.0', id, method, params })
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error as Error)
      }
    })
  }

  private send(message: unknown) {
    if (!this.child) {throw new Error('bridge connection is not open')}
    this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private onData(chunk: string) {
    this.buffer += chunk
    let newline = this.buffer.indexOf('\n')

    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      newline = this.buffer.indexOf('\n')

      if (line) {this.onMessage(line)}
    }
  }

  private onMessage(line: string) {
    let message: { id?: number; result?: unknown; error?: { message?: string } }

    try {
      message = JSON.parse(line)
    } catch {
      return
    }

    if (typeof message.id !== 'number') {return}
    const entry = this.pending.get(message.id)

    if (!entry) {return}
    clearTimeout(entry.timer)
    this.pending.delete(message.id)

    if (message.error) {entry.reject(new Error(message.error.message || 'bridge error'))}
    else {entry.resolve(message.result)}
  }
}
