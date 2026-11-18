/**
 * The first-launch setup contract shared by the main process
 * (`native/setup-service.ts`) and the renderer (`window.spqrDesktop.setup`).
 * Types only — safe to import from renderer code.
 */
import type { MemoryNote } from './memory/types'

export type StepState = 'ok' | 'action' | 'error' | 'unknown'

export interface SetupStatus {
  onboarded: boolean
  /** No SPQR setup settings were ever saved on this machine: a genuinely first launch
   *  (or an install from before setup existed). Only then may a working install be
   *  marked onboarded silently. */
  firstRun: boolean
  bridge: {
    repo: string | null
    /** Found automatically but not saved yet (the UI can offer "Use this folder"). */
    suggestedRepo: string | null
    repoState: StepState
    repoMessage?: string
    venv: StepState
    config: StepState
    registry: StepState
    uv: boolean
    service: 'active' | 'inactive' | 'missing' | 'unknown'
    serviceMessage?: string
  }
  agents: { id: string; cliFound: boolean }[]
  slots: string[]
  /** Agents each slot may task (its registry `agents` ceiling). Missing = unknown. */
  slotAgents: Record<string, string[]>
  library: {
    path: string | null
    suggestedPath: string | null
    state: StepState
    noteCount: number
    message?: string
  }
}

export type ActionResult =
  | { ok: true; status: SetupStatus }
  | { ok: false; error: string; log?: string; status: SetupStatus }

export interface SetupApi {
  status(): Promise<SetupStatus>
  /** Native folder picker; null when cancelled. */
  chooseFolder(kind: 'bridge' | 'library'): Promise<string | null>
  setBridgeRepo(path: string): Promise<ActionResult>
  /** `uv sync` in the Bridge folder. */
  installBridge(): Promise<ActionResult>
  /** bridge.local.toml from the example + an empty registry, each only if missing. */
  createBridgeConfig(): Promise<ActionResult>
  /** Write the user service if missing, daemon-reload, enable --now. */
  installService(): Promise<ActionResult>
  startService(): Promise<ActionResult>
  /** New slot token + one appended registry principal (backup first). */
  connectSlot(input: { name: string; agents: string[] }): Promise<ActionResult>
  setLibraryPath(path: string): Promise<ActionResult>
  complete(): Promise<SetupStatus>
  reset(): Promise<SetupStatus>
}

/** A note from the Library folder. `id` is the path relative to the folder. */
export type LibraryNote = MemoryNote

export interface LibraryApi {
  /** Read-only listing of the chosen Library of Alexandria folder. */
  list(): Promise<{ directory: string | null; notes: LibraryNote[]; truncated: boolean }>
}
