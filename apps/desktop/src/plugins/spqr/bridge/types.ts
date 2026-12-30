/** Renderer view of the SPQR bridge. Mirrors the bridge's own tool results; nothing here is authority. */
export interface BridgeStatus {
  configDir: string
  repo: string
  daemonRunning: boolean
  scriptFound: boolean
  slots: string[]
  /** Slots that have a token but that Rubicon does not know yet. */
  waitingSlots?: string[]
  defaultWorkspace?: string
  forumWorkspace?: string
}

export interface BridgeAgent {
  id: string
  adapter: string
  enabled: boolean
  access_modes: string[]
  write_possible_with_grant: boolean
  description: string
  limitations: string[]
  /** Missing from a Bridge that has no agent switches. */
  status?: AgentState
}

export type AgentState = 'on' | 'off' | 'out_of_usage' | 'not_set_up'

export interface AgentSwitch {
  id: string
  state: AgentState
  /** False when the running Bridge could not be asked whether the agent has usage left. */
  usageKnown: boolean
  programMissing: boolean
  /** Runs outside every sandbox, so turning it on asks the user first. */
  unconfined: boolean
}

export interface AgentSwitches {
  agents: AgentSwitch[]
  /** Why there is nothing to switch. */
  problem?: string
  note?: string
}

export interface AgentSwitchApi {
  list(): Promise<AgentSwitches>
  /** Works only during the user's own click on that switch. */
  set(agent: string, enabled: boolean): Promise<AgentSwitches>
}

export interface BridgeAgents {
  agents: BridgeAgent[]
  max_timeout_seconds: number
  note?: string
}

export interface BridgeTask {
  task_id: string
  agent_id: string
  state: string
  terminal: boolean
  access?: string
  workspace?: string
  /** Unix seconds, set when the daemon starts running the task. `null` while queued. */
  started_at?: number | null
  /** Unix seconds, set once the task finishes. `null` while queued or running. */
  finished_at?: number | null
  /** Seconds; the bridge fills it only after `finished_at`, so it is null while running. */
  duration_seconds?: number | null
  /** The task's own deadline in seconds; present on the daemon's view. */
  timeout_seconds?: number | null
  result_text?: string | null
  error?: string | null
  stderr_tail?: string | null
  return_code?: number | null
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
}

export interface ForumTaskInput extends StartInput {
  room_id: string
}

export interface BridgeApi {
  status(): Promise<BridgeStatus>
  setDaemonEnabled(enabled: boolean): Promise<BridgeStatus>
  agents(slot: string): Promise<BridgeAgents>
  forumRoomTeams(): Promise<ForumRoomTeams>
  setForumRoomTeamMember(roomId: string, member: ForumRoomTeamMember, allowed: boolean): Promise<ForumRoomTeams>
  start(input: StartInput): Promise<BridgeTask>
  startForumTask(input: ForumTaskInput): Promise<BridgeTask>
  get(input: { slot: string; task_id: string; wait_seconds?: number }): Promise<BridgeTask>
  cancel(input: { slot: string; task_id: string }): Promise<BridgeTask>
  jobs(): Promise<StoredJob[]>
  /** Slots whose jobs could not be read in the last `jobs()` call. */
  unreadJobSlots?(): Promise<string[]>
  writeForumTopic(input: { slug: string; markdown: string }): Promise<{ path: string }>
}
