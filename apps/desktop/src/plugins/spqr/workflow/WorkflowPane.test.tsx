// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { BridgeApi } from '../bridge/types'
import { WORKFLOW_LAYOUT_KEY } from './layout'
import { WorkflowPane } from './WorkflowPane'

const refetch = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('../../hermes-bots/data', () => ({
  useRoster: () => ({ data: { profiles: [] }, refetch })
}))

vi.mock('../../hermes-bots/create-dialog', () => ({
  CreateAgentDialog: ({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated?: (bot: { name: string }) => void }) => open
    ? <button onClick={() => { onCreated?.({ name: 'new-bot' }); onClose() }} type="button">Finish custom bot</button>
    : null
}))

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  refetch.mockClear()
})

function api(): BridgeApi {
  return {
    status: vi.fn(async () => ({ configDir: '', repo: '', daemonRunning: true, scriptFound: true, slots: ['caesar', 'augustus'] })),
    agents: vi.fn(async slot => ({
      agents: [{ id: 'codex', adapter: 'test', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] }],
      max_timeout_seconds: 10,
      note: slot
    })),
    setDaemonEnabled: vi.fn(), forumRoomTeams: vi.fn(), setForumRoomTeamMember: vi.fn(), start: vi.fn(), startForumTask: vi.fn(), get: vi.fn(), cancel: vi.fn(), jobs: vi.fn()
  } as unknown as BridgeApi
}

test('assigns full identities and connects positions independently of their order', async () => {
  render(<WorkflowPane api={api()} />)
  const delegator = screen.getByRole('combobox', { name: 'Delegator occupant' })
  const positionTwo = screen.getByRole('combobox', { name: 'Position 2 occupant' })

  await waitFor(() => expect(delegator.querySelectorAll('option')).toHaveLength(3))
  fireEvent.change(delegator, { target: { value: 'caesar\0codex' } })
  fireEvent.change(positionTwo, { target: { value: 'augustus\0codex' } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Position 2 grapevine source' }), { target: { value: 'delegator' } })

  await waitFor(() => {
    const saved = JSON.parse(localStorage.getItem(WORKFLOW_LAYOUT_KEY)!)
    expect(saved.positions.delegator.occupant).toEqual({ slot: 'caesar', agentId: 'codex' })
    expect(saved.positions['position-2'].occupant).toEqual({ slot: 'augustus', agentId: 'codex' })
    expect(saved.vines['vine-position-2']).toMatchObject({ fromPositionId: 'delegator', toPositionId: 'position-2' })
  })
})

test('reuses custom bot creation without opening a canonical chat', async () => {
  render(<WorkflowPane api={api()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Create custom bot' }))
  fireEvent.click(screen.getByRole('button', { name: 'Finish custom bot' }))

  expect(await screen.findByText(/new-bot created; waiting for Bridge registration/)).toBeTruthy()
  expect(refetch).toHaveBeenCalled()
})
