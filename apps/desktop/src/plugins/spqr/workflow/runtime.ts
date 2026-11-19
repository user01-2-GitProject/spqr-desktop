/**
 * The Bridge side of a Workflow delegation, shared by every door that gives
 * the Imperator (or any position) a task: the Bridge window, the Workflow
 * window and the Forum chat. Tasks go through the shared SPQR task list so
 * they show in the Bridge jobs, the Workflow stream and the Colosseum.
 */
import type { BridgeBot } from '../bridge/bots'
import { buildEmperorTaskContext } from '../bridge/emperor-prompt'
import type { Emperor } from '../bridge/emperors'
import { loadSpqrTask, startSpqrTask, type StartedSpqrTask } from '../bridge/tasks'
import type { BridgeApi, BridgeTask, StoredJob } from '../bridge/types'
import { JUDGMENT_ROOM, WORK_ROOM } from '../game/duty'

import { runDelegation, type Delegation, type DelegationRuntime } from './delegation'
import { rememberWorkflowTaskLayout, type WorkflowLayout } from './layout'

/** A task that outlives this is left running in the Bridge, not abandoned
 *  silently: the caller reports it as still running. */
export const TASK_WAIT_LIMIT_MS = 15 * 60_000

/** The Bridge refuses a context over 20,000 characters; stay under it with room to spare. */
export const MAX_CONTEXT_CHARS = 19_000

/** Keep the start (role, persona) and the end (closing rules), cut the middle. */
export function clipContext(context: string, max = MAX_CONTEXT_CHARS): string {
  if (context.length <= max) {return context}
  const marker = '\n\n[… context cut to fit the Rubicon limit …]\n\n'
  const keep = max - marker.length
  const head = Math.ceil(keep / 2)

  return context.slice(0, head) + marker + context.slice(context.length - (keep - head))
}

export class TaskStillRunning extends Error {
  constructor(readonly taskId: string) {
    super(`Still running after ${Math.round(TASK_WAIT_LIMIT_MS / 60_000)} minutes; follow it in the Praetorium jobs.`)
  }
}

export function bridgeErrorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)

  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** Poll a task until it ends (or the wait limit passes). */
export async function waitForBridgeTask(api: BridgeApi, slot: string, taskId: string, limitMs = TASK_WAIT_LIMIT_MS, now = Date.now): Promise<BridgeTask> {
  const deadline = now() + limitMs
  let view = await api.get({ slot, task_id: taskId, wait_seconds: 5 })

  while (!view.terminal) {
    if (now() >= deadline) {throw new TaskStillRunning(taskId)}
    view = await api.get({ slot, task_id: taskId, wait_seconds: 5 })
  }

  return view
}

/** The agent's own `error:` line from its stderr, which names the real cause
 *  (e.g. omp's "Failed to load pi_natives native addon") when the Bridge only
 *  says "malformed_output: empty output". */
export function stderrCause(stderr?: string | null): string | undefined {
  return stderr?.split('\n').map(line => line.trim()).find(line => /^error:/i.test(line))
}

/** What a finished task said, as a delegation result. */
export function taskOutcome(view: BridgeTask): { ok: boolean; text: string } {
  if (view.state === 'succeeded') {return { ok: true, text: view.result_text?.trim() || '(no answer)' }}

  const cause = stderrCause(view.stderr_tail)

  if (view.error) {return { ok: false, text: cause && !view.error.includes(cause) ? `${view.error} (${cause})` : view.error }}

  return { ok: false, text: view.stderr_tail?.trim() || `Task ${view.state}.` }
}

export interface BridgeDelegationOptions {
  api: BridgeApi
  layout: WorkflowLayout
  workspace: string
  emperor: Emperor
  bots?: BridgeBot[]
  grantId?: string
  /** Access for a position; bots may carry their own default. */
  accessFor?: (botId?: string) => 'read_only' | 'write'
  /** Room for workers (a combiner always sits in the Pulvinar). */
  workRoom?: string | null
  /** Extra context for the position the task is given to (e.g. the Forum conversation). */
  rootContext?: string
  rootId?: string
  onStarted?: (started: StartedSpqrTask) => void
  onUpdate?: (delegation: Delegation) => void
}

export function bridgeDelegationRuntime(options: BridgeDelegationOptions): DelegationRuntime {
  const { api, layout, bots = [] } = options
  const jobsByTask = new Map<string, StoredJob>()
  const accessFor = options.accessFor ?? ((botId?: string) => bots.find(bot => bot.id === botId)?.defaultAccess ?? 'read_only')

  return {
    emperorContext: buildEmperorTaskContext(options.emperor),
    extraFor: node => [
      node.occupant.botId ? bots.find(bot => bot.id === node.occupant.botId)?.notes : undefined,
      node.positionId === options.rootId ? options.rootContext : undefined
    ].filter(Boolean).join('\n\n') || undefined,
    start: async ({ occupant, task, context, combines }) => {
      const started = await startSpqrTask(api, {
        agent_id: occupant.agentId,
        task,
        workspace: options.workspace.trim(),
        grant_id: options.grantId?.trim() || undefined,
        access: accessFor(occupant.botId),
        context: clipContext(context)
      }, combines ? JUDGMENT_ROOM : options.workRoom ?? WORK_ROOM)
      jobsByTask.set(started.view.task_id, started.job)
      rememberWorkflowTaskLayout(started.view.task_id, layout)
      options.onStarted?.(started)

      return { taskId: started.view.task_id }
    },
    wait: async taskId => {
      const job = jobsByTask.get(taskId)!
      const view = await waitForBridgeTask(api, job.slot, taskId)

      await loadSpqrTask(api, job).catch(() => undefined)

      return taskOutcome(view)
    },
    onUpdate: options.onUpdate
  }
}

/** Give `task` to the position `rootId`; it travels along the grapevines. */
export function delegateThroughBridge(rootId: string, task: string, options: BridgeDelegationOptions): Promise<Delegation> {
  return runDelegation(options.layout, rootId, task.trim(), bridgeDelegationRuntime({ ...options, rootId }))
}
