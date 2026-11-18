// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { BridgeApi, BridgeTask } from '../bridge/types'
import { addWorkflowPosition, assignWorkflowOccupant, createWorkflowLayout, createWorkflowVineId, plugWorkflowVine } from '../workflow/layout'
import { $workflowDelegations } from '../workflow/delegation'
import { updateWorkflowLayout } from '../workflow/store'
import { EveryoneChat } from './EveryoneChat'
import { $everyoneChatTimestamps } from './everyone-metrics'
import { $forumTranscript, FORUM_RECIPIENTS_KEY, IMPERATOR, saveForumRecipients } from './forum'

const ids = ['claude', 'codex', 'gemini', 'iggy', 'omp']

function bridge(start: (input: { agent_id: string; task: string; context?: string }) => Promise<Partial<BridgeTask>>) {
  const results = new Map<string, Partial<BridgeTask>>()

  return {
    status: vi.fn(async () => ({ daemonRunning: true, scriptFound: true, configDir: '', repo: '/repo', defaultWorkspace: '/work', slots: ['spqr-desktop'] })),
    agents: vi.fn(async () => ({ max_timeout_seconds: 60, agents: ids.map(id => ({ id, adapter: id, enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] })) })),
    start: vi.fn(async (input: { agent_id: string; task: string; context?: string }) => {
      const view = { task_id: `t-${input.agent_id}`, agent_id: input.agent_id, state: 'succeeded', terminal: true, ...(await start(input)) }
      results.set(view.task_id, view)
      return view
    }),
    get: vi.fn(async ({ task_id }: { task_id: string }) => results.get(task_id)),
    jobs: vi.fn(async () => [])
  } as unknown as BridgeApi
}

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  $forumTranscript.set([])
  $workflowDelegations.set([])
  $everyoneChatTimestamps.set([])
  updateWorkflowLayout(() => createWorkflowLayout())
})

async function say(text: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Message the Forum' }), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

test('sends only to the agents picked, in parallel, not to everyone', async () => {
  saveForumRecipients(['codex', 'iggy'])
  const api = bridge(async ({ agent_id }) => ({ result_text: `reply from ${agent_id}` }))

  render(<EveryoneChat api={api} />)
  await screen.findByText('To codex, iggy')
  await say('Hello room')

  expect(await screen.findByText('reply from codex')).toBeTruthy()
  expect(await screen.findByText('reply from iggy')).toBeTruthy()
  expect(api.start).toHaveBeenCalledTimes(2)
  expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ slot: 'spqr-desktop', agent_id: 'codex', task: 'Hello room', access: 'read_only' }))
})

test('an @mention overrides the picked recipients', async () => {
  saveForumRecipients(['codex'])
  const api = bridge(async ({ agent_id }) => ({ result_text: `reply from ${agent_id}` }))

  render(<EveryoneChat api={api} />)
  await screen.findByText('To codex')
  await say('@omp what do you think?')

  expect(await screen.findByText('reply from omp')).toBeTruthy()
  expect(api.start).toHaveBeenCalledTimes(1)
})

test('caps one message at three agents and says who was left out', async () => {
  saveForumRecipients(ids)
  const api = bridge(async ({ agent_id }) => ({ result_text: `reply from ${agent_id}` }))

  render(<EveryoneChat api={api} />)
  await screen.findByText('To claude, codex, gemini')
  await say('Everyone?')

  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Only 3 agents per message; not sent to iggy, omp.')
  await waitFor(() => expect(api.start).toHaveBeenCalledTimes(3))
})

test('agents see the conversation so far', async () => {
  saveForumRecipients(['codex'])
  const api = bridge(async ({ agent_id }) => ({ result_text: `reply from ${agent_id}` }))

  render(<EveryoneChat api={api} />)
  await screen.findByText('To codex')
  await say('First question')
  await screen.findByText('reply from codex')
  await say('Second question')

  await waitFor(() => expect(api.start).toHaveBeenCalledTimes(2))
  const context = vi.mocked(api.start).mock.calls[1]![0].context!
  expect(context).toContain('Jimmy: First question')
  expect(context).toContain('codex: reply from codex')
})

test('the Imperator answers through the Workflow grapevines', async () => {
  updateWorkflowLayout(current => {
    let next = assignWorkflowOccupant(current, 'delegator', { slot: 'spqr-desktop', agentId: 'codex' })
    next = addWorkflowPosition(next)
    const helper = next.positionOrder.at(-1)!
    next = assignWorkflowOccupant(next, helper, { slot: 'spqr-desktop', agentId: 'iggy' })
    return plugWorkflowVine(next, createWorkflowVineId(), 'delegator', helper)
  })
  saveForumRecipients([IMPERATOR])
  const api = bridge(async ({ agent_id }) => ({ result_text: agent_id === 'codex' ? 'combined answer' : 'helper notes' }))

  render(<EveryoneChat api={api} />)
  await screen.findByText('To the Imperator')
  await say('Plan the release')

  expect(await screen.findByText('combined answer')).toBeTruthy()
  const calls = vi.mocked(api.start).mock.calls.map(([input]) => input)
  expect(calls.map(call => call.agent_id)).toEqual(['iggy', 'codex'])
  expect(calls[1]!.context).toContain('helper notes')
  expect(calls[1]!.context).toContain('SPQR Forum')
})

test('a failed reply is shown but not counted as a message', async () => {
  saveForumRecipients(['codex', 'omp'])
  const api = bridge(async ({ agent_id }) => {
    if (agent_id === 'omp') {throw new Error("Error invoking remote method 'bridge:start': Error: round_cap_reached: 5 rounds used")}

    return { result_text: `reply from ${agent_id}` }
  })

  render(<EveryoneChat api={api} />)
  await screen.findByText('To codex, omp')
  await say('Hello room')

  expect(await screen.findByText('reply from codex')).toBeTruthy()
  expect(await screen.findByText('Could not answer: round_cap_reached: 5 rounds used')).toBeTruthy()
  // Jimmy's turn plus the one successful reply.
  await waitFor(() => expect($everyoneChatTimestamps.get()).toHaveLength(2))
})

test('remembers the conversation and the recipients', async () => {
  saveForumRecipients(['gemini'])
  const api = bridge(async ({ agent_id }) => ({ result_text: `reply from ${agent_id}` }))

  render(<EveryoneChat api={api} />)
  await screen.findByText('To gemini')
  fireEvent.click(screen.getByRole('button', { name: 'codex' }))
  await say('Keep this')
  await screen.findByText('reply from gemini')

  expect(JSON.parse(localStorage.getItem(FORUM_RECIPIENTS_KEY)!)).toEqual(['gemini', 'codex'])
  expect(JSON.parse(localStorage.getItem('spqr:forum:transcript:v1')!).map((message: { text: string }) => message.text)).toContain('Keep this')
})
