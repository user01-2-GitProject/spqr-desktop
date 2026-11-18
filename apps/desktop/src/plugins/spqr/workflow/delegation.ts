/**
 * Workflow delegation: a task given to a position travels along its
 * grapevines. Every occupied position a vine leads to works on the task first
 * (recursively, in parallel); then the position's own agent receives the task
 * together with what came back up the vines and gives the combined answer.
 * A position with no vines simply works on the task itself.
 *
 * Only the Imperator (the `delegator` position) speaks with the emperor's
 * voice. Workers get a plain role prompt: a persona prepended to a worker's
 * task pulls small models away from the instruction itself.
 */
import { atom } from 'nanostores'

import { TASK_FIRST_RULE } from '../bridge/emperor-prompt'

import type { WorkflowLayout, WorkflowOccupant } from './layout'

export const DELEGATOR_ID = 'delegator'
/** Deep enough for an Imperator → Adiutor → helper chain, shallow enough to bound usage. */
export const MAX_DELEGATION_DEPTH = 3
/** A worker's report as passed up a vine; the Bridge caps a whole context at 20,000 characters. */
export const REPORT_CHARS = 4_000

const clipReport = (text: string) => text.length > REPORT_CHARS ? `${text.slice(0, REPORT_CHARS)}\n[… report cut at ${REPORT_CHARS} characters]` : text

export interface DelegationNode {
  positionId: string
  label: string
  occupant: WorkflowOccupant
  children: DelegationNode[]
}

export type DelegationStepState = 'waiting' | 'queued' | 'running' | 'succeeded' | 'failed'

export interface DelegationStep {
  positionId: string
  label: string
  agentId: string
  /** True for a step that combines what its vines sent back. */
  combines: boolean
  state: DelegationStepState
  taskId?: string
  result?: string
  error?: string
}

export interface Delegation {
  id: string
  rootId: string
  task: string
  steps: DelegationStep[]
  state: 'running' | 'succeeded' | 'failed'
  result?: string
  error?: string
  startedAt: number
}

/** The positions a task given to `rootId` reaches, as a tree. Unoccupied
 *  positions and cycles end a branch; depth is capped. */
export function delegationTree(layout: WorkflowLayout, rootId: string, maxDepth = MAX_DELEGATION_DEPTH): DelegationNode | null {
  const build = (positionId: string, depth: number, seen: ReadonlySet<string>): DelegationNode | null => {
    const position = layout.positions[positionId]

    if (!position?.occupant) {return null}

    const next = new Set(seen).add(positionId)
    const children = depth >= maxDepth
      ? []
      : Object.values(layout.vines)
        .filter(vine => vine.fromPositionId === positionId && !next.has(vine.toPositionId))
        .sort((a, b) => layout.positionOrder.indexOf(a.toPositionId) - layout.positionOrder.indexOf(b.toPositionId))
        .map(vine => build(vine.toPositionId, depth + 1, next))
        .filter((node): node is DelegationNode => node !== null)

    return { positionId, label: position.label, occupant: position.occupant, children }
  }

  return build(rootId, 0, new Set())
}

/** Steps in the order they run: workers before whoever combines their answers. */
export function delegationSteps(tree: DelegationNode): DelegationStep[] {
  const steps: DelegationStep[] = []
  const visit = (node: DelegationNode) => {
    node.children.forEach(visit)
    steps.push({ positionId: node.positionId, label: node.label, agentId: node.occupant.agentId, combines: node.children.length > 0, state: 'waiting' })
  }

  visit(tree)

  return steps
}

export interface ChildReport {
  label: string
  agentId: string
  ok: boolean
  text: string
}

/** What a position is told. The emperor persona is only for the Imperator. */
export function delegationContext(input: {
  node: DelegationNode
  reports: ChildReport[]
  emperorContext?: string
  extra?: string
}): string {
  const { node, reports } = input
  const parts: string[] = []

  if (node.positionId === DELEGATOR_ID && input.emperorContext) {parts.push(input.emperorContext)}

  parts.push(
    node.positionId === DELEGATOR_ID
      ? 'You are the Imperator of this SPQR Workflow.'
      : `You are ${node.label} in an SPQR Workflow. Do the task yourself and answer it directly.`
  )

  if (reports.length) {
    parts.push(
      'The positions connected to you by grapevines worked on this task first. Their reports:',
      ...reports.map(report => `--- ${report.label} (${report.agentId})${report.ok ? '' : ' FAILED'} ---\n${clipReport(report.text)}`),
      'Combine their work into one final answer to the task. Say plainly where a report failed or disagrees.'
    )
  }

  if (input.extra) {parts.push(input.extra)}

  // The Bridge appends this context after the task, so a persona would be the
  // last thing the model reads; end on the task instead.
  if (node.positionId === DELEGATOR_ID && input.emperorContext) {parts.push(TASK_FIRST_RULE)}

  return parts.join('\n\n')
}

export interface DelegationRuntime {
  /** Start one task for an occupant; resolves with its task id. */
  start: (input: { occupant: WorkflowOccupant; task: string; context: string; combines: boolean }) => Promise<{ taskId: string }>
  /** Resolve once the task is terminal. */
  wait: (taskId: string, occupant: WorkflowOccupant) => Promise<{ ok: boolean; text: string }>
  emperorContext?: string
  /** Standing notes for a position (e.g. a bot's notes). */
  extraFor?: (node: DelegationNode) => string | undefined
  onUpdate?: (delegation: Delegation) => void
}

export const $workflowDelegations = atom<Delegation[]>([])

function publish(delegation: Delegation) {
  const others = $workflowDelegations.get().filter(item => item.id !== delegation.id)
  $workflowDelegations.set([delegation, ...others].slice(0, 20))
}

/** Run a task through the tree rooted at `rootId`. Never throws for an agent's
 *  failure: a failed worker is reported upward, a failed root fails the run. */
export async function runDelegation(layout: WorkflowLayout, rootId: string, task: string, runtime: DelegationRuntime): Promise<Delegation> {
  const tree = delegationTree(layout, rootId)

  if (!tree) {throw new Error('That position has no agent to give the task to.')}

  let delegation: Delegation = {
    id: `delegation-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    rootId,
    task,
    steps: delegationSteps(tree),
    state: 'running',
    startedAt: Date.now()
  }
  const update = (positionId: string, patch: Partial<DelegationStep>) => {
    delegation = { ...delegation, steps: delegation.steps.map(step => step.positionId === positionId ? { ...step, ...patch } : step) }
    publish(delegation)
    runtime.onUpdate?.(delegation)
  }

  publish(delegation)
  runtime.onUpdate?.(delegation)

  const work = async (node: DelegationNode): Promise<{ ok: boolean; text: string }> => {
    const childResults = await Promise.all(node.children.map(async child => ({ child, result: await work(child) })))
    const reports = childResults.map(({ child, result }) => ({ label: child.label, agentId: child.occupant.agentId, ok: result.ok, text: result.text }))
    const context = delegationContext({ node, reports, emperorContext: runtime.emperorContext, extra: runtime.extraFor?.(node) })

    try {
      update(node.positionId, { state: 'queued' })
      const { taskId } = await runtime.start({ occupant: node.occupant, task, context, combines: node.children.length > 0 })
      update(node.positionId, { state: 'running', taskId })
      const result = await runtime.wait(taskId, node.occupant)
      update(node.positionId, result.ok ? { state: 'succeeded', result: result.text } : { state: 'failed', error: result.text })

      return result
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      update(node.positionId, { state: 'failed', error: text })

      return { ok: false, text }
    }
  }

  const final = await work(tree)
  delegation = { ...delegation, state: final.ok ? 'succeeded' : 'failed', result: final.ok ? final.text : undefined, error: final.ok ? undefined : final.text }
  publish(delegation)
  runtime.onUpdate?.(delegation)

  return delegation
}
