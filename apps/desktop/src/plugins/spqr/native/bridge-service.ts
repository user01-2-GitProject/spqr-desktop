/**
 * Desktop side of the SPQR bridge. Each slot (caesar, claude-code, codex, …) is reached the
 * documented way: run `scripts/spqr-v2 SLOT`, which forwards to the shared `spqr-bridge` daemon.
 * The desktop never reads token contents; the launcher does. Slots are discovered from the
 * `*.token` files in the SPQR config dir. Local job details are remembered in jobs.json;
 * the bridge ledger supplies jobs started elsewhere when list_tasks is available.
 */
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { AgentState, AgentSwitches } from '../bridge/types'

import { McpStdioClient, type SpawnSpec } from './mcp-stdio'
import { runProgram } from './setup-ipc'
import { isExecutable, parseBridgeAgents, parseRegistryPrincipals, type SetupDeps } from './setup-service'

const SLOT_RE = /^[a-z][a-z0-9_-]{0,31}$/
const MAX_JOBS = 200
const MAX_TASK = 20_000
const FORUM_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/
const MAX_FORUM_TOPIC = 2_000_000
const POLL_WAIT_MAX = 10
interface ReportedAgent {
  status: AgentState
  /** 'unknown' when the Bridge could not read whether the agent has usage left. */
  usage?: string
}

const AGENT_STATES: readonly unknown[] = ['on', 'off', 'out_of_usage', 'not_set_up'] satisfies AgentState[]

/**
 * "Not there yet" is a fact the Forum may show as empty; every other read
 * failure is unknown and must reach the caller instead of becoming a zero.
 */
function missingPath(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT'
}

function readFailure(message: string, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error)

  return new Error(`${message}: ${detail}`)
}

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
  /** Slots that have a token but that Rubicon does not know yet. */
  waitingSlots: string[]
  /** Where tasks run by default: the SPQR project's workspaces folder, next to the bridge repo. */
  defaultWorkspace: string
  forumWorkspace: string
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

/** Env wins, then the folder chosen in SPQR setup, then the conventional location. */
export function defaultBridgePaths(env: NodeJS.ProcessEnv = process.env, savedRepo: string | null = null): BridgePaths {
  const home = env.HOME || os.homedir()

  return {
    configDir: env.SPQR_CONFIG_DIR || path.join(home, '.config', 'spqr'),
    repo: env.SPQR_REPO || savedRepo || path.join(home, 'Projects', 'SPQR', 'bridge')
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
  private readonly answering = new Set<string>()
  private readonly unread = new Set<string>()
  private readonly jobsFile: string
  private readonly forumTeamsFile: string
  private readonly runSystemctl: SystemctlRunner

  constructor(
    private paths: BridgePaths,
    stateDir: string,
    private readonly makeClient: ClientFactory = spec => new McpStdioClient(spec),
    systemctlRunner?: SystemctlRunner,
    private readonly run: SetupDeps['run'] = runProgram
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

  /** The slots Rubicon lets in. */
  slots(): string[] {
    const known = this.registeredSlots()

    return this.slotTokens().filter(name => !known || known.has(name))
  }

  private slotTokens(): string[] {
    let entries: string[]

    try {
      entries = readdirSync(this.paths.configDir)
    } catch (error) {
      // No config dir yet means no slots are configured: a real empty.
      if (missingPath(error)) {return []}

      throw readFailure('SPQR slot list could not be read', error)
    }

    return entries
      .filter(name => name.endsWith('.token'))
      .map(name => name.slice(0, -'.token'.length))
      .filter(name => SLOT_RE.test(name))
      .sort()
  }

  /** Rubicon refuses a token whose slot is not in its registry. Null when the registry can not be read or names none: then Rubicon itself says what is wrong. */
  private registeredSlots(): Set<string> | null {
    try {
      const names = Object.keys(parseRegistryPrincipals(readFileSync(path.join(this.paths.configDir, 'registry.toml'), 'utf8')))

      return names.length ? new Set(names) : null
    } catch {
      return null
    }
  }

  async status(): Promise<BridgeStatus> {
    const slots = this.slots()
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
      slots,
      waitingSlots: this.slotTokens().filter(name => !slots.includes(name)),
      defaultWorkspace: this.defaultWorkspace(),
      forumWorkspace: this.forumWorkspace()
    }
  }

  private defaultWorkspace() {
    return [path.join(path.dirname(this.paths.repo), 'workspaces'), path.join(this.paths.repo, 'workspaces')].find(existsSync) ?? path.join(this.paths.repo, 'workspaces')
  }

  /** The Forum's own workspace: Forum turns get their own Bridge lineage, and topic files live here. */
  private forumWorkspace() {
    return path.join(this.defaultWorkspace(), 'forum')
  }

  /** Mirror one Forum topic to forum/<slug>.md. The renderer names the topic, never a path. */
  async writeForumTopic(raw: unknown): Promise<{ path: string }> {
    const input = (raw ?? {}) as Record<string, unknown>
    const slug = input.slug

    if (typeof slug !== 'string' || !FORUM_SLUG.test(slug)) {throw new Error('invalid_slug')}

    if (typeof input.markdown !== 'string') {throw new Error('markdown is invalid')}

    if (input.markdown.length > MAX_FORUM_TOPIC) {throw new Error('too_large')}
    const dir = this.forumWorkspace()
    mkdirSync(path.dirname(dir), { recursive: true })

    if (!existsSync(dir)) {mkdirSync(dir)}

    // Work tasks can change the workspace: refuse a forum folder that is (or leads through) a link.
    if (!lstatSync(dir).isDirectory() || realpathSync(dir) !== path.join(realpathSync(path.dirname(dir)), 'forum')) {
      throw new Error('forum_folder_unsafe')
    }
    const target = path.join(dir, `${slug}.md`)
    // A fresh, exclusive temp name: 'wx' never follows or reuses a planted file or link.
    const tmp = path.join(dir, `.${slug}.${randomBytes(6).toString('hex')}.tmp`)

    try {
      writeFileSync(tmp, input.markdown, { flag: 'wx', mode: 0o644 })
      renameSync(tmp, target)
    } catch (error) {
      rmSync(tmp, { force: true })
      throw error
    }

    return { path: target }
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
    const name = this.slot(slot)

    try {
      return await this.call(name, 'list_agents', {})
    } catch (error) {
      this.unread.add(name)
      throw error
    }
  }

  /** Every agent in the Bridge configuration with its state, or the reason why none can be switched. */
  async agentSwitches(): Promise<AgentSwitches> {
    const { config, python, registry } = this.switchFiles

    if (![python, config, registry].every(existsSync)) {
      return { agents: [], problem: 'Rubicon is not set up on this computer. Open Settings, choose SPQR setup and run it again.' }
    }

    let states: Record<string, ReportedAgent>

    try {
      states = await this.switchCommand()
    } catch (error) {
      return { agents: [], problem: (error as Error).message }
    }

    const live = await this.runningAgents(readFileSync(registry, 'utf8'))

    if ('problem' in live) {return { agents: [], problem: live.problem }}
    const configured = new Map(parseBridgeAgents(readFileSync(config, 'utf8')).map(agent => [agent.id, agent]))

    return {
      agents: await Promise.all(Object.entries(states).map(async ([id, reported]) => {
        const { adapter, binary } = configured.get(id) ?? {}

        return {
          id,
          state: live.states[id] ?? reported.status,
          usageKnown: reported.usage !== 'unknown' && (id in live.states || reported.status === 'out_of_usage'),
          programMissing: Boolean(binary) && !(await isExecutable(binary!)),
          unconfined: !adapter || adapter === 'hermes'
        }
      })),
      ...(live.note ? { note: live.note } : {})
    }
  }

  /** `confirmUnconfined` asks the user before an agent that runs outside every sandbox is turned on. */
  async setAgentSwitch(raw: unknown, confirmUnconfined: (agent: string) => Promise<boolean>): Promise<AgentSwitches> {
    const { agent: id, enabled } = (raw ?? {}) as Record<string, unknown>

    if (typeof enabled !== 'boolean') {throw new Error('enabled must be a boolean')}
    const current = await this.agentSwitches()

    if (current.problem) {throw new Error(current.problem)}
    const agent = current.agents.find(item => item.id === id)

    if (!agent) {throw new Error('unknown agent')}

    if (enabled && agent.unconfined && !(await confirmUnconfined(agent.id))) {return current}
    await this.switchCommand('--agent', agent.id, enabled ? '--on' : '--off')

    return this.agentSwitches()
  }

  private get switchFiles() {
    return {
      python: path.join(this.paths.repo, '.venv', 'bin', 'python'),
      config: path.join(this.paths.repo, 'config', 'bridge.local.toml'),
      registry: path.join(this.paths.configDir, 'registry.toml')
    }
  }

  private async switchCommand(...change: string[]): Promise<Record<string, ReportedAgent>> {
    const { config, python, registry } = this.switchFiles
    const args = ['-m', 'spqr_bridge.slot', 'agents', '--config', config, '--registry', registry, ...change]
    const { stderr, stdout } = await this.run(python, args, { cwd: this.paths.repo, timeoutMs: 30_000 })

    if (/invalid choice: '?agents'?/.test(stderr)) {
      throw new Error('This is an older version of Rubicon, which has no switches. Update Rubicon to turn agents on and off here.')
    }

    let answer: { ok?: unknown; error?: { message?: unknown }; agents?: Record<string, ReportedAgent> }

    try {
      answer = JSON.parse(stdout)
    } catch {
      throw new Error(`Rubicon could not read the switches: ${stderr.trim().split('\n').pop() || 'it gave no answer'}`)
    }

    const refusal = answer?.error?.message

    if (typeof refusal === 'string') {
      throw new Error(/^(cannot open )?agent switch (file|names)/.test(refusal)
        ? `Rubicon can not use the file with the switches (${refusal}). Rubicon starts no new jobs until it is repaired or removed; running jobs can still be read and stopped. The file: ${path.join(path.dirname(registry), 'agent-switches.json')} - without it, every agent goes back to its setting in the Rubicon configuration.`
        : refusal)
    }

    const agents = answer?.agents ?? {}

    if (answer?.ok !== true || !Object.keys(agents).length || Object.values(agents).some(agent => !AGENT_STATES.includes(agent?.status))) {
      throw new Error('SPQR did not understand the answer of this version of Rubicon.')
    }

    return agents
  }

  /** What the running service says, through the fewest connections that together may use every agent. */
  private async runningAgents(registry: string): Promise<{ problem: string } | { states: Record<string, AgentState>; note?: string }> {
    if (!existsSync(this.socket)) {
      return { states: {}, note: 'Rubicon is not running, so no agent gets jobs now. What you choose here counts once it runs.' }
    }

    const allowed = parseRegistryPrincipals(registry)
    const covered = new Set<string>()
    const slots = this.slots().filter(slot => allowed[slot]).sort((a, b) => allowed[b]!.length - allowed[a]!.length).filter(slot => {
      const adds = allowed[slot]!.some(agent => !covered.has(agent))
      allowed[slot]!.forEach(agent => covered.add(agent))

      return adds
    })
    let reason = 'it has no connection SPQR can use'
    const answers = await Promise.all(slots.map(async slot => {
      const client = this.connect(slot)

      try {
        return ((await client.callTool('list_agents', {})) as { agents: { id: string; status?: AgentState }[] }).agents
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error)

        return []
      } finally {
        client.close()
      }
    }))
    const agents = answers.flat()

    if (!agents.length) {return { problem: `SPQR could not ask the running Rubicon about its agents: ${reason}` }}

    if (agents.some(agent => !AGENT_STATES.includes(agent.status))) {
      return { problem: 'Rubicon was updated, but the old version is still running and does not follow these switches. Turn Rubicon off and on in the Praetorium.' }
    }

    return { states: Object.fromEntries(agents.map(agent => [agent.id, agent.status!])) }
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
    let raw: string

    try {
      raw = readFileSync(this.forumTeamsFile, 'utf8')
    } catch (error) {
      // No roster file yet means no room teams have been configured: a real empty.
      if (missingPath(error)) {return {}}

      throw readFailure('SPQR forum team roster could not be read', error)
    }

    let value: unknown

    try {
      value = JSON.parse(raw)
    } catch (error) {
      throw readFailure('SPQR forum team roster is not valid JSON', error)
    }

    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('SPQR forum team roster is not an object')
    }

    return Object.fromEntries(Object.entries(value).flatMap(([roomId, members]) => {
      if (!roomId || roomId.length > 128 || !Array.isArray(members)) {return []}
      const valid = members.filter(member => this.isForumMember(member))

      return valid.length ? [[roomId, valid]] : []
    }))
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

  async listedJobs(): Promise<StoredJob[]> {
    const local = this.jobs()
    if (!existsSync(this.socket)) {return local}
    const jobs = new Map(local.map(job => [`${job.slot}\0${job.task_id}`, job]))
    const listings = await Promise.all([...this.answering].map(async slot => ({ slot, tasks: await this.listTasks(slot) })))

    for (const { slot, tasks } of listings) {
      for (const row of tasks) {
        if (!row || typeof row.task_id !== 'string' || typeof row.agent_id !== 'string'
          || typeof row.state !== 'string' || typeof row.created_at !== 'number') {continue}
        const key = `${slot}\0${row.task_id}`
        const previous = jobs.get(key)
        jobs.set(key, {
          slot, task_id: row.task_id, agent_id: row.agent_id,
          task: previous?.task ?? '', workspace: previous?.workspace ?? '',
          access: previous?.access ?? 'unknown', created_at: previous?.created_at ?? row.created_at * 1000,
          state: row.state, terminal: row.finished_at != null,
          ...(previous?.forum_room_id ? { forum_room_id: previous.forum_room_id } : {})
        })
      }
    }
    return [...jobs.values()].sort((a, b) => b.created_at - a.created_at)
  }

  private async listTasks(slot: string) {
    try {
      const { tasks } = (await this.call(slot, 'list_tasks', { limit: 100 })) as { tasks?: unknown }

      if (!Array.isArray(tasks)) {throw new Error('invalid list_tasks response')}
      this.unread.delete(slot)

      return tasks
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)

      if (/Unknown tool: list_tasks|unknown_tool/.test(reason)) {
        this.unread.delete(slot)
      } else {
        this.answering.delete(slot)
        this.unread.add(slot)
        console.warn(`[spqr] Rubicon jobs for slot ${slot} could not be read: ${reason}`)
      }

      return []
    }
  }

  /** Slots that refused their last job listing or connection, so `listedJobs()` lacks what only the Bridge knows. */
  unreadJobSlots(): string[] {
    return [...this.unread]
  }

  jobs(): StoredJob[] {
    let raw: string

    try {
      raw = readFileSync(this.jobsFile, 'utf8')
    } catch (error) {
      // No history yet means this desktop has never started a task: a real empty.
      if (missingPath(error)) {return []}

      throw readFailure('SPQR job history could not be read', error)
    }

    let value: unknown

    try {
      value = JSON.parse(raw)
    } catch (error) {
      throw readFailure('SPQR job history is not valid JSON', error)
    }

    if (!Array.isArray(value)) {throw new Error('SPQR job history is not a list')}

    return value
  }

  close() {
    for (const client of this.clients.values()) {client.close()}
    this.clients.clear()
    this.answering.clear()
    this.unread.clear()
  }

  /** SPQR setup chose a Bridge folder: drop connections made through the old one. */
  setRepo(repo: string) {
    if (repo === this.paths.repo) {return}

    this.close()
    this.paths = { ...this.paths, repo }
  }

  private slot(value: unknown): string {
    if (typeof value !== 'string' || !SLOT_RE.test(value) || !this.slots().includes(value)) {
      throw new Error('unknown slot')
    }

    return value
  }

  private connect(slot: string) {
    return this.makeClient({
      command: this.script,
      args: [slot],
      env: { ...process.env, SPQR_CONFIG_DIR: this.paths.configDir }
    })
  }

  private async call(slot: string, tool: string, args: Record<string, unknown>, timeoutMs?: number) {
    // Never run the standalone bridge from the desktop: it would take the lock from every other agent.
    if (!existsSync(this.socket)) {throw new Error('bridge_daemon_not_running: start it with systemctl --user start spqr-bridge')}
    let client = this.clients.get(slot)

    if (!client) {
      client = this.connect(slot)
      this.clients.set(slot, client)
    }

    const result = await client.callTool(tool, args, timeoutMs)
    if (this.clients.get(slot) === client) {this.answering.add(slot)}

    return result
  }

  private remember(job: StoredJob) {
    const jobs = this.cachedJobs().filter(j => !(j.slot === job.slot && j.task_id === job.task_id))
    this.write([job, ...jobs].slice(0, MAX_JOBS))
  }

  private update(slot: string, taskId: string, view: { state?: string; terminal?: boolean }) {
    const jobs = this.cachedJobs()
    const job = jobs.find(j => j.slot === slot && j.task_id === taskId)

    if (!job || (job.state === view.state && job.terminal === Boolean(view.terminal))) {return}
    job.state = view.state ?? job.state
    job.terminal = Boolean(view.terminal)
    this.write(jobs)
  }

  /**
   * The cache as this process should rewrite it. A corrupt or unreadable cache
   * is not authority and is replaced by the write that follows; `jobs()` stays
   * the honest reader for anything the Forum displays.
   */
  private cachedJobs(): StoredJob[] {
    try {
      return this.jobs()
    } catch {
      return []
    }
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
