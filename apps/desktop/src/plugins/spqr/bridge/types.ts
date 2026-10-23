/** Renderer view of the SPQR bridge. Mirrors the bridge's own tool results; nothing here is authority. */
export interface BridgeStatus {
  configDir: string
  repo: string
  daemonRunning: boolean
  scriptFound: boolean
  slots: string[]
  defaultWorkspace?: string
}

export interface BridgeAgent {
  id: string
  adapter: string
  enabled: boolean
  access_modes: string[]
  write_possible_with_grant: boolean
  description: string
  limitations: string[]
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
  duration_seconds?: number | null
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
}

export interface StartInput {
  slot: string
  agent_id: string
  task: string
  workspace: string
  context?: string
  grant_id?: string
  access?: 'read_only' | 'write'
}

export interface BridgeApi {
  status(): Promise<BridgeStatus>
  setDaemonEnabled(enabled: boolean): Promise<BridgeStatus>
  agents(slot: string): Promise<BridgeAgents>
  start(input: StartInput): Promise<BridgeTask>
  get(input: { slot: string; task_id: string; wait_seconds?: number }): Promise<BridgeTask>
  cancel(input: { slot: string; task_id: string }): Promise<BridgeTask>
  jobs(): Promise<StoredJob[]>
}
