import { describe, expect, it } from 'vitest'

import { buildEmperorTaskContext, TASK_FIRST_RULE } from '../bridge/emperor-prompt'
import { EMPERORS, personaFor } from '../bridge/emperors'

import { delegationContext, delegationSteps, delegationTree, runDelegation, type DelegationRuntime } from './delegation'
import { assignWorkflowOccupant, createWorkflowLayout, plugWorkflowVine, type WorkflowLayout } from './layout'

const occupant = (agentId: string) => ({ slot: 'caesar', agentId })

/** Imperator(puq) → II(omp-local), Imperator → III(codex); IV unoccupied but vined from II. */
function layout(): WorkflowLayout {
  let next = createWorkflowLayout(4)
  next = assignWorkflowOccupant(next, 'delegator', occupant('puq'))
  next = assignWorkflowOccupant(next, 'position-2', occupant('omp-local'))
  next = assignWorkflowOccupant(next, 'position-3', occupant('codex'))
  next = plugWorkflowVine(next, 'v1', 'delegator', 'position-2')
  next = plugWorkflowVine(next, 'v2', 'delegator', 'position-3')
  next = plugWorkflowVine(next, 'v3', 'position-2', 'position-4')

  return next
}

function fakeRuntime(results: Record<string, { ok: boolean; text: string }> = {}) {
  const started: { agentId: string; context: string; at: number }[] = []
  let clock = 0
  const runtime: DelegationRuntime = {
    emperorContext: 'You are Augustus.',
    start: async ({ occupant: who, context }) => {
      started.push({ agentId: who.agentId, context, at: clock++ })

      return { taskId: `t-${who.agentId}` }
    },
    wait: async (_taskId, who) => results[who.agentId] ?? { ok: true, text: `${who.agentId} says done` }
  }

  return { runtime, started }
}

describe('delegation tree', () => {
  it('follows vines from the position, skipping unoccupied positions', () => {
    const tree = delegationTree(layout(), 'delegator')!

    expect(tree.occupant.agentId).toBe('puq')
    expect(tree.children.map(child => child.occupant.agentId)).toEqual(['omp-local', 'codex'])
    expect(tree.children[0]!.children).toEqual([])
  })

  it('stops at cycles and at the depth cap', () => {
    let looped = plugWorkflowVine(layout(), 'v4', 'position-2', 'delegator')
    looped = assignWorkflowOccupant(looped, 'position-4', occupant('omp'))
    const tree = delegationTree(looped, 'delegator', 1)!

    expect(tree.children.every(child => child.children.length === 0)).toBe(true)
    expect(delegationTree(looped, 'delegator')!.children[0]!.children.map(child => child.occupant.agentId)).toEqual(['omp'])
  })

  it('a position with no agent cannot take a task', () => {
    expect(delegationTree(layout(), 'position-4')).toBeNull()
  })

  it('orders workers before whoever combines their answers', () => {
    expect(delegationSteps(delegationTree(layout(), 'delegator')!).map(step => [step.agentId, step.combines])).toEqual([
      ['omp-local', false],
      ['codex', false],
      ['puq', true]
    ])
  })
})

describe('what each position is told', () => {
  it('only the Imperator gets the emperor persona', () => {
    const tree = delegationTree(layout(), 'delegator')!

    expect(delegationContext({ node: tree, reports: [], emperorContext: 'You are Augustus.' })).toContain('You are Augustus.')
    expect(delegationContext({ node: tree.children[0]!, reports: [], emperorContext: 'You are Augustus.' })).not.toContain('Augustus')
  })

  it('ends the Imperator context on the task, not the persona', () => {
    const tree = delegationTree(layout(), 'delegator')!
    const report = { label: 'II', agentId: 'omp-local', ok: true, text: '12' }
    const imperator = delegationContext({ node: tree, reports: [report], emperorContext: 'You are Augustus.' })

    expect(imperator.trimEnd().endsWith(TASK_FIRST_RULE)).toBe(true)
    expect(delegationContext({ node: tree.children[0]!, reports: [], emperorContext: 'You are Augustus.' })).not.toContain(TASK_FIRST_RULE)
    expect(delegationContext({ node: tree, reports: [] })).not.toContain(TASK_FIRST_RULE)
  })
})

describe('running a delegation', () => {
  it('runs the vined workers first, then hands their reports to the Imperator', async () => {
    const { runtime, started } = fakeRuntime()

    const result = await runDelegation(layout(), 'delegator', 'Count the rooms', runtime)

    expect(started.map(item => item.agentId)).toEqual(['omp-local', 'codex', 'puq'])
    expect(started[2]!.context).toContain('omp-local says done')
    expect(started[2]!.context).toContain('codex says done')
    expect(result).toMatchObject({ state: 'succeeded', result: 'puq says done' })
    expect(result.steps.every(step => step.state === 'succeeded')).toBe(true)
  })

  it('with the real emperor persona, only the Imperator gets it, without the choice menu, ending on the task', async () => {
    const { runtime, started } = fakeRuntime()
    const augustus = EMPERORS.find(emperor => emperor.id === 'augustus')!

    await runDelegation(layout(), 'delegator', 'List the files', { ...runtime, emperorContext: buildEmperorTaskContext(augustus) })

    const imperator = started.find(item => item.agentId === 'puq')!.context
    const workers = started.filter(item => item.agentId !== 'puq')

    for (const option of personaFor('augustus')!.signatureOptions) {expect(imperator).not.toContain(option.offer)}
    expect(imperator).not.toContain('Whenever you give the user a choice')
    expect(imperator).toContain('Speak as Augustus')
    expect(imperator.trimEnd().endsWith(TASK_FIRST_RULE)).toBe(true)
    workers.forEach(worker => expect(worker.context).not.toContain('Augustus'))
  })

    it('a failed worker is reported upward and the Imperator still answers', async () => {
    const { runtime, started } = fakeRuntime({ codex: { ok: false, text: 'usage limit' } })

    const result = await runDelegation(layout(), 'delegator', 'Count the rooms', runtime)

    expect(started[2]!.context).toContain('FAILED')
    expect(started[2]!.context).toContain('usage limit')
    expect(result.state).toBe('succeeded')
    expect(result.steps.find(step => step.agentId === 'codex')).toMatchObject({ state: 'failed', error: 'usage limit' })
  })

  it('a position without vines just works on the task itself', async () => {
    const { runtime, started } = fakeRuntime()

    const result = await runDelegation(layout(), 'position-3', 'Check one file', runtime)

    expect(started.map(item => item.agentId)).toEqual(['codex'])
    expect(started[0]!.context).not.toContain('Augustus')
    expect(result.steps).toHaveLength(1)
  })

  it('a start error fails that step without throwing', async () => {
    const { runtime } = fakeRuntime()
    runtime.start = async ({ occupant: who }) => {
      if (who.agentId === 'puq') {throw new Error('no_progress')}

      return { taskId: `t-${who.agentId}` }
    }

    const result = await runDelegation(layout(), 'delegator', 'Count the rooms', runtime)

    expect(result).toMatchObject({ state: 'failed', error: 'no_progress' })
  })
})
