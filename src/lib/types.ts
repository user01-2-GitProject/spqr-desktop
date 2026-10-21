/**
 * Hand-picked subset of the gateway contract. The full, generated set is in the
 * agent repo at apps/shared/src/gateway-contract.generated.ts — copy shapes
 * from there as you add features.
 */

export interface SessionRow {
  id: string
  title?: string
  preview?: string
  started_at?: number
  message_count?: number
  source?: string
}

export interface SessionLiveInfo {
  model?: string
  provider?: string
  reasoning_effort?: string
  fast?: boolean
  yolo?: boolean
  cwd?: string
  branch?: string | null
  running?: boolean
  title?: string
  personality?: string
  [key: string]: unknown
}

export interface TranscriptMessage {
  role: string
  text?: string | null
  content?: unknown
  name?: string | null
  context?: string | null
  args?: Record<string, unknown> | null
  reasoning?: string | null
  timestamp?: number | null
  tool_call_id?: string | null
  [key: string]: unknown
}

export interface SessionOpenResult {
  session_id: string
  stored_session_id?: string | null
  message_count: number
  messages: TranscriptMessage[]
  info: SessionLiveInfo
  running?: boolean
}

export interface Usage {
  model?: string
  input?: number
  output?: number
  reasoning?: number
  total?: number
  calls?: number
  context_used?: number | null
  context_max?: number | null
  context_percent?: number | null
}

export interface ModelProvider {
  slug: string
  name: string
  is_current?: boolean
  models: string[]
  [key: string]: unknown
}

export interface ProfileRow {
  name: string
  path?: string
  is_default?: boolean
  model?: string
  provider?: string
  description?: string
  display_name?: string
  skill_count?: number
}

export interface CronJob {
  job_id: string
  name?: string
  skill?: string | null
  skills?: string[]
  prompt_preview?: string
  schedule?: string
  repeat?: number | string | null
  deliver?: string | null
  next_run_at?: string | null
  last_run_at?: string | null
  last_status?: string | null
  enabled?: boolean
  paused?: boolean
  state?: string
  [key: string]: unknown
}

export interface Toolset {
  name: string
  description?: string
  tool_count?: number
  enabled: boolean
}

export interface McpServer {
  name: string
  transport: string
  url?: string | null
  command?: string | null
  enabled: boolean
  source?: string
  [key: string]: unknown
}

export type ApprovalChoice = 'once' | 'session' | 'always' | 'deny'

export interface ClarifyQuestion {
  qid: string
  question: string
  choices?: string[] | null
  multi_select?: boolean
}

export interface CompletionItem {
  text: string
  display?: string
  meta?: string
  kind?: string | null
}
