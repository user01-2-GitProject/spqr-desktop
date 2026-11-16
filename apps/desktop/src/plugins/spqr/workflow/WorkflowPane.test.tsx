// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { BridgeApi } from '../bridge/types'
import { WORKFLOW_LAYOUT_KEY } from './layout'
import { WorkflowPane } from './WorkflowPane'
import { assignWorkflowOccupant, createWorkflowLayout, plugWorkflowVine } from './layout'
import { $workflowLayout, updateWorkflowLayout } from './store'
import { saveBridgeBots } from '../bridge/bots'

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  updateWorkflowLayout(() => createWorkflowLayout())
})

function api(): BridgeApi {
  return {
    status: vi.fn(async () => ({ configDir: '', repo: '', daemonRunning: true, scriptFound: true, slots: ['caesar', 'augustus'] })),
    agents: vi.fn(async slot => ({
      agents: ['claude', 'codex', 'gemini', 'iggy', 'omp'].map(id => ({ id, adapter: 'test', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] })),
      max_timeout_seconds: 10,
      note: slot
    })),
    setDaemonEnabled: vi.fn(), forumRoomTeams: vi.fn(), setForumRoomTeamMember: vi.fn(), start: vi.fn(), startForumTask: vi.fn(), get: vi.fn(), cancel: vi.fn(), jobs: vi.fn()
  } as unknown as BridgeApi
}

test('assigns full identities and connects positions independently of their order', async () => {
  render(<WorkflowPane api={api()} />)
  const delegator = screen.getByRole('combobox', { name: 'Legatus occupant' })
  const positionTwo = screen.getByRole('combobox', { name: 'Adiutor II occupant' })

  await waitFor(() => expect(delegator.querySelectorAll('option')).toHaveLength(6))
  expect(new Set(Array.from(delegator.querySelectorAll('option')).slice(1).map(option => option.value)).size).toBe(5)
  fireEvent.change(delegator, { target: { value: 'agent\0caesar\0codex' } })
  fireEvent.change(positionTwo, { target: { value: 'agent\0caesar\0claude' } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Adiutor II grapevine source' }), { target: { value: 'delegator' } })

  await waitFor(() => {
    const saved = JSON.parse(localStorage.getItem(WORKFLOW_LAYOUT_KEY)!)
    expect(saved.positions.delegator.occupant).toEqual({ slot: 'caesar', agentId: 'codex' })
    expect(saved.positions['position-2'].occupant).toEqual({ slot: 'caesar', agentId: 'claude' })
    expect(Object.values(saved.vines)).toContainEqual(expect.objectContaining({ fromPositionId: 'delegator', toPositionId: 'position-2' }))
  })
})

test('shows a selected SPQR bot as a bot, even when its base agent is unavailable', () => {
  const bot = { id: 'scribe', name: 'Scribe', slot: 'caesar', agentId: 'codex', notes: 'Notes', defaultAccess: 'read_only' as const }
  saveBridgeBots([bot])
  const layout = assignWorkflowOccupant(createWorkflowLayout(2), 'position-2', { slot: bot.slot, agentId: bot.agentId, botId: bot.id })
  updateWorkflowLayout(() => layout)
  render(<WorkflowPane />)
  const picker = screen.getByRole('combobox', { name: 'Adiutor II occupant' }) as HTMLSelectElement
  expect(picker.value).toBe('bot\0scribe')
  expect(Array.from(picker.options).filter(option => option.value === 'bot\0scribe')).toHaveLength(1)
  expect(picker.selectedOptions[0]?.textContent).toContain('Scribe')
  expect($workflowLayout.get().positions['position-2']?.occupant?.botId).toBe('scribe')
})

test('does not delete a moved vine when its former target gets a new vine', () => {
  let layout = createWorkflowLayout(4)
  layout = plugWorkflowVine(layout, 'vine-position-2', 'delegator', 'position-3')
  updateWorkflowLayout(() => layout)
  render(<WorkflowPane />)

  fireEvent.change(screen.getByRole('combobox', { name: 'Adiutor II grapevine source' }), { target: { value: 'delegator' } })

  expect($workflowLayout.get().vines['vine-position-2']).toEqual({
    id: 'vine-position-2',
    fromPositionId: 'delegator',
    toPositionId: 'position-3'
  })
  expect(Object.values($workflowLayout.get().vines)).toContainEqual(expect.objectContaining({
    fromPositionId: 'delegator',
    toPositionId: 'position-2'
  }))
  expect(Object.keys($workflowLayout.get().vines)).toHaveLength(2)
})

test('adds and removes Adiutor positions without changing structural identifiers', () => {
  render(<WorkflowPane />)

  expect(document.querySelector('[data-position-id="delegator"] .spqr-workflow-position-heading strong')?.textContent).toBe('Legatus')
  expect(Array.from(document.querySelectorAll('.spqr-workflow-position-heading strong')).map(node => node.textContent)).toEqual([
    'Legatus', 'Adiutor', 'Adiutor', 'Adiutor'
  ])
  expect(screen.queryByRole('button', { name: /Remove Legatus/ })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Add Adiutor' }))
  expect($workflowLayout.get().positionOrder).toContain('position-5')
  expect(document.querySelectorAll('.spqr-workflow-position-heading strong')).toHaveLength(5)

  fireEvent.click(screen.getByRole('button', { name: 'Remove Adiutor II' }))
  expect($workflowLayout.get().positions['position-2']).toBeUndefined()
  expect($workflowLayout.get().positionOrder).not.toContain('position-2')
})
