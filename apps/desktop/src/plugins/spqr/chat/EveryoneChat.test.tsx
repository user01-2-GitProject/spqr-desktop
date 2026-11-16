// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import type { BridgeApi } from '../bridge/types'
import { EveryoneChat } from './EveryoneChat'
import { $everyoneChatTimestamps } from './everyone-metrics'

test('sends one group turn to every enabled bridge agent', async () => {
  const ids = ['claude', 'codex', 'gemini', 'iggy', 'omp']
  const api = {
    status: vi.fn(async () => ({ daemonRunning: true, scriptFound: true, configDir: '', repo: '/repo', defaultWorkspace: '/work', slots: ['spqr-desktop', 'caesar'] })),
    agents: vi.fn(async (slot: string) => ({ max_timeout_seconds: 60, agents: ids.map(id => ({ id, adapter: id, enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] })), note: slot })),
    start: vi.fn(async ({ agent_id }: { agent_id: string }) => ({ task_id: agent_id, agent_id, state: 'done', terminal: true, result_text: `reply from ${agent_id}` })),
    get: vi.fn()
  } as unknown as BridgeApi

  render(<EveryoneChat api={api} />)
  await screen.findByText('5 participants')
  fireEvent.change(screen.getByRole('textbox', { name: 'Message everyone' }), { target: { value: 'Hello room' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))

  await waitFor(() => expect(api.start).toHaveBeenCalledTimes(5))
  expect(api.agents).toHaveBeenCalledTimes(1)
  ids.forEach(id => expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ slot: 'spqr-desktop', agent_id: id, task: 'Hello room' })))
  expect(await screen.findByText('reply from codex')).toBeTruthy()
})

test('does not count a failed reply as a group-chat message', async () => {
  $everyoneChatTimestamps.set([])
  const api = {
    status: vi.fn(async () => ({ daemonRunning: true, scriptFound: true, configDir: '', repo: '/repo', defaultWorkspace: '/work', slots: ['spqr-desktop', 'caesar'] })),
    agents: vi.fn(async () => ({ max_timeout_seconds: 60, agents: ['codex', 'caesar'].map(id => ({ id, adapter: id, enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] })) })),
    start: vi.fn(async ({ agent_id }: { agent_id: string }) => {
      if (agent_id === 'caesar') {throw new Error('bridge down')}

      return { task_id: agent_id, agent_id, state: 'done', terminal: true, result_text: `reply from ${agent_id}` }
    }),
    get: vi.fn()
  } as unknown as BridgeApi

  render(<EveryoneChat api={api} />)
  await screen.findByText('2 participants')
  fireEvent.change(screen.getByRole('textbox', { name: 'Message everyone' }), { target: { value: 'Hello room' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))

  expect(await screen.findByText('reply from codex')).toBeTruthy()
  expect(await screen.findByText('Could not answer: bridge down')).toBeTruthy()
  // The user's turn plus the one successful reply; the failure is not a message.
  await waitFor(() => expect($everyoneChatTimestamps.get()).toHaveLength(2))
})
