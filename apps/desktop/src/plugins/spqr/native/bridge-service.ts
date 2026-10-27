/**
 * Desktop side of the SPQR bridge. Each slot (caesar, claude-code, codex, …) is reached the
 * documented way: run `scripts/spqr-v2 SLOT`, which forwards to the shared `spqr-bridge` daemon.
 * The desktop never reads token contents; the launcher does. Slots are discovered from the
 * `*.token` files in the SPQR config dir. Jobs the page starts are remembered locally because
 * the bridge has no "list my jobs" tool.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { McpStdioClient, type SpawnSpec } from './mcp-stdio'

const SLOT_RE = /^[a-z][a-z0-9_-]{0,31}$/
const MAX_JOBS = 200
const MAX_TASK = 20_000
const POLL_WAIT_MAX = 10

export interface BridgePaths {
  configDir: string
  repo: string
}

export interface BridgeStatus {
  configDir: string
  repo: string
  daemonRunning: boolean
  scriptFound: boolean
  slots: string[]
  /** Where tasks run by default: the SPQR project's workspaces folder, next to the bridge repo. */
  defaultWorkspace: string
}

export interface StoredJob {
  slot: string
  task_id: string
  agent_id: string
  task: string
  workspace: string
  access: string
  created_at: number
  state: string
  terminal: boolean
  forum_room_id?: string
}

export interface ForumRoomTeamMember {
  slot: string
  agentId: string
}

export type ForumRoomTeams = Record<string, ForumRoomTeamMember[]>

export interface StartInput {
  slot: string
  agent_id: string
  task: string
  workspace: string
  context?: string
  grant_id?: string
  access?: 'read_only' | 'write'
  timeout_seconds?: number
}

type ClientFactory = (spec: SpawnSpec) => Pick<McpStdioClient, 'callTool' | 'close'>
type SystemctlRunner = (args: string[]) => Promise<string>

export function defaultBridgePaths(env: NodeJS.ProcessEnv = process.env): BridgePaths {
  const home = env.HOME || os.homedir()

  return {
    configDir: env.SPQR_CONFIG_DIR || path.join(home, '.config', 'spqr'),
    repo: env.SPQR_REPO || path.join(home, 'Projects', 'SPQR', 'bridge')
  }
}

function text(value: unknown, field: string, max: number, required = true): string | undefined {
  if (value === undefined || value === null || value === '') {
    if (required) {throw new Error(`${field} is required`)}

    return undefined
  }

  if (typeof value !== 'string' || value.length > max) {throw new Error(`${field} is invalid`)}

  return value
}

export class BridgeService {
  private clients = new Map<string, Pick<McpStdioClient, 'callTool' | 'close'>>()
  private readonly jobsFile: string
  private readonly forumTeamsFile: string
  private readonly runSystemctl: SystemctlRunner

  constructor(
    private readonly paths: BridgePaths,
    stateDir: string,
    private readonly makeClient: ClientFactory = spec => new McpStdioClient(spec),
    systemctlRunner?: SystemctlRunner
  ) {
    this.jobsFile = path.join(stateDir, 'jobs.json')
    this.forumTeamsFile = path.join(stateDir, 'forum-room-teams.json')
    this.runSystemctl = systemctlRunner ?? (args => this.systemctl(args))
  }

  private get script() {
    return path.join(this.paths.repo, 'scripts', 'spqr-v2')
  }

  private get socket() {
    return path.join(this.paths.configDir, 'bridge.sock')
  }

  slots(): string[] {
    try {
      return readdirSync(this.paths.configDir)
        .filter(name => name.endsWith('.token'))
        .map(name => name.slice(0, -'.token'.length))
        .filter(name => SLOT_RE.test(name))
        .sort()
    } catch {
      return []
    }
  }

  async status(): Promise<BridgeStatus> {
    let serviceActive: boolean | null = null

    if (process.platform === 'linux') {
      try {
        const state = await this.runSystemctl(['show', '--property=ActiveState', '--value', 'spqr-bridge.service'])
        serviceActive = state.trim() === 'active'
      } catch {
        // Keep the socket check as a fallback when systemd is unavailable to this process.
      }
    }

    return {
      configDir: this.paths.configDir,
      repo: this.paths.repo,
      // systemd is authoritative when available: keep the Stop control available
      // during startup or if the daemon's socket has gone stale.
      daemonRunning: serviceActive ?? existsSync(this.socket),
      scriptFound: existsSync(this.script),
      slots: this.slots(),
      defaultWorkspace: [path.join(path.dirname(this.paths.repo), 'workspaces'), path.join(this.paths.repo, 'workspaces')].find(existsSync) ?? path.join(this.paths.repo, 'workspaces')
    }
  }

  async setDaemonEnabled(enabled: unknown): Promise<BridgeStatus> {
    if (typeof enabled !== 'boolean') {throw new Error('enabled must be a boolean')}

    if (process.platform !== 'linux') {throw new Error('SPQR bridge controls require Linux systemd')}

    await this.runSystemctl([enabled ? 'start' : 'stop', 'spqr-bridge.service'])

    // Drop desktop-owned MCP clients as the shared daemon shuts down. They will
    // reconnect lazily after the user starts the bridge again.
    if (!enabled) {this.close()}

    return this.status()
  }

  async agents(slot: unknown) {
    return this.call(this.slot(slot), 'list_agents', {})
  }

  async start(raw: unknown) {
    return this.startTask(raw)
  }

  async startForumTask(raw: unknown) {
    const input = (raw ?? {}) as Record<string, unknown>
    const roomId = text(input.room_id, 'room_id', 128)!
    const slot = this.slot(input.slot)
    const agentId = text(input.agent_id, 'agent', 64)!
    const team = this.forumRoomTeams()[roomId] ?? []

    if (!team.some(member => member.slot === slot && member.agentId === agentId)) {
      throw new Error('forum_room_team_denied')
    }

    return this.startTask({ ...input, slot, agent_id: agentId, access: 'read_only' }, roomId)
  }

  async setForumRoomTeamMember(raw: unknown) {
    const input = (raw ?? {}) as Record<string, unknown>
    const roomId = text(input.room_id, 'room_id', 128)!
    const member = this.validateForumMember(input.member)
    const allowed = input.allowed

    if (typeof allowed !== 'boolean') {throw new Error('allowed must be a boolean')}

    const teams = this.forumRoomTeams()
    const current = teams[roomId] ?? []
    const next = allowed
      ? [...current.filter(item => item.slot !== member.slot || item.agentId !== member.agentId), member]
      : current.filter(item => item.slot !== member.slot || item.agentId !== member.agentId)

    if (next.length) {teams[roomId] = next} else {delete teams[roomId]}
    this.writeForumRoomTeams(teams)

    return teams
  }

  forumRoomTeams(): ForumRoomTeams {
    try {
      const value: unknown = JSON.parse(readFileSync(this.forumTeamsFile, 'utf8'))

      if (!value || typeof value !== 'object' || Array.isArray(value)) {return {}}

      return Object.fromEntries(Object.entries(value).flatMap(([roomId, members]) => {
        if (!roomId || roomId.length > 128 || !Array.isArray(members)) {return []}
        const valid = members.filter(member => this.isForumMember(member))

        return valid.length ? [[roomId, valid]] : []
      }))
    } catch {
      return {}
    }
  }

  private async startTask(raw: unknown, forumRoomId?: string) {
    const input = (raw ?? {}) as Record<string, unknown>
    const slot = this.slot(input.slot)
    const access = forumRoomId ? 'read_only' : input.access === 'write' ? 'write' : 'read_only'

    const args: StartInput & { idempotency_key: string } = {
      slot,
      agent_id: text(input.agent_id, 'agent', 64)!,
      task: text(input.task, 'task', MAX_TASK)!,
      workspace: text(input.workspace, 'workspace', 4096)!,
      context: text(input.context, 'context', MAX_TASK, false),
      grant_id: text(input.grant_id, 'grant', 32, false),
      access,
      timeout_seconds: typeof input.timeout_seconds === 'number' ? Math.floor(input.timeout_seconds) : undefined,
      idempotency_key: randomUUID()
    }

    if (!path.isAbsolute(args.workspace)) {throw new Error('workspace must be an absolute path')}
    const { slot: _slot, ...tool } = args
    const view = (await this.call(slot, 'start_task', tool)) as { task_id: string; state?: string; terminal?: boolean }

    this.remember({
      slot,
      task_id: view.task_id,
      agent_id: args.agent_id,
      task: args.task.slice(0, 500),
      workspace: args.workspace,
      access,
      created_at: Date.now(),
      state: view.state ?? 'queued',
      terminal: Boolean(view.terminal),
      forum_room_id: forumRoomId
    })

    return view
  }

  async get(raw: unknown) {
    const input = (raw ?? {}) as Record<string, unknown>
    const slot = this.slot(input.slot)
    const taskId = text(input.task_id, 'task_id', 64)!
    const wait = Math.max(0, Math.min(POLL_WAIT_MAX, Number(input.wait_seconds) || 0))

    const view = (await this.call(slot, 'get_task', { task_id: taskId, wait_seconds: wait }, (wait + 30) * 1000)) as {
      state?: string
      terminal?: boolean
    }

    this.update(slot, taskId, view)

    return view
  }

  async cancel(raw: unknown) {
    const input = (raw ?? {}) as Record<string, unknown>
    const slot = this.slot(input.slot)
    const taskId = text(input.task_id, 'task_id', 64)!
    const view = (await this.call(slot, 'cancel_task', { task_id: taskId }, 120_000)) as { state?: string; terminal?: boolean }

    this.update(slot, taskId, view)

    return view
  }

  jobs(): StoredJob[] {
    try {
      const value = JSON.parse(readFileSync(this.jobsFile, 'utf8'))

      return Array.isArray(value) ? value : []
    } catch {
      return []
    }
  }

  close() {
    for (const client of this.clients.values()) {client.close()}
    this.clients.clear()
  }

  private slot(value: unknown): string {
    if (typeof value !== 'string' || !SLOT_RE.test(value) || !this.slots().includes(value)) {
      throw new Error('unknown slot')
    }

    return value
  }

  private async call(slot: string, tool: string, args: Record<string, unknown>, timeoutMs?: number) {
    // Never run the standalone bridge from the desktop: it would take the lock from every other agent.
    if (!existsSync(this.socket)) {throw new Error('bridge_daemon_not_running: start it with systemctl --user start spqr-bridge')}
    let client = this.clients.get(slot)

    if (!client) {
      client = this.makeClient({
        command: this.script,
        args: [slot],
        env: { ...process.env, SPQR_CONFIG_DIR: this.paths.configDir }
      })
      this.clients.set(slot, client)
    }

    return client.callTool(tool, args, timeoutMs)
  }

  private remember(job: StoredJob) {
    const jobs = this.jobs().filter(j => !(j.slot === job.slot && j.task_id === job.task_id))
    this.write([job, ...jobs].slice(0, MAX_JOBS))
  }

  private update(slot: string, taskId: string, view: { state?: string; terminal?: boolean }) {
    const jobs = this.jobs()
    const job = jobs.find(j => j.slot === slot && j.task_id === taskId)

    if (!job || (job.state === view.state && job.terminal === Boolean(view.terminal))) {return}
    job.state = view.state ?? job.state
    job.terminal = Boolean(view.terminal)
    this.write(jobs)
  }

  private write(jobs: StoredJob[]) {
    mkdirSync(path.dirname(this.jobsFile), { recursive: true })
    const tmp = `${this.jobsFile}.tmp`
    writeFileSync(tmp, JSON.stringify(jobs, null, 2), { mode: 0o600 })
    renameSync(tmp, this.jobsFile)
  }

  private isForumMember(value: unknown): value is ForumRoomTeamMember {
    return typeof value === 'object' && value !== null
      && typeof (value as ForumRoomTeamMember).slot === 'string' && SLOT_RE.test((value as ForumRoomTeamMember).slot)
      && typeof (value as ForumRoomTeamMember).agentId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test((value as ForumRoomTeamMember).agentId)
  }

  private validateForumMember(value: unknown): ForumRoomTeamMember {
    if (!this.isForumMember(value)) {throw new Error('member is invalid')}

    return { slot: value.slot, agentId: value.agentId }
  }

  private writeForumRoomTeams(teams: ForumRoomTeams) {
    mkdirSync(path.dirname(this.forumTeamsFile), { recursive: true })
    const tmp = `${this.forumTeamsFile}.tmp`
    writeFileSync(tmp, JSON.stringify(teams, null, 2), { mode: 0o600 })
    renameSync(tmp, this.forumTeamsFile)
  }

  private systemctl(args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile('systemctl', ['--user', ...args], { timeout: 20_000, windowsHide: true }, (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || error.message))
        } else {
          resolve(stdout)
        }
      })
    })
  }
}
