// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { resetForumEntities } from './entities'
import { $forumSelectedDestination, resetForumGame } from './navigation'
import { RoomTaskPanel } from './RoomTaskPanel'

type BridgeApi = NonNullable<Window['hermesDesktop']['spqrBridge']>
type StartInput = Parameters<BridgeApi['start']>[0]

afterEach(() => {
  cleanup()
  resetForumGame()
  resetForumEntities()
  vi.restoreAllMocks()
})

function fakeApi(overrides: Partial<BridgeApi> = {}): BridgeApi {
  return {
    status: vi.fn(async () => ({ configDir: '/config', repo: '/spqr', daemonRunning: true, scriptFound: true, slots: ['caesar'], defaultWorkspace: '/spqr/workspaces' })),
    setDaemonEnabled: vi.fn(),
    agents: vi.fn(async () => ({ agents: [{ id: 'codex', adapter: 'codex', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] }], max_timeout_seconds: 60 })),
    start: vi.fn(async (input: StartInput) => ({ task_id: 'task-1', agent_id: input.agent_id, state: 'completed', terminal: true, result_text: 'Room reviewed.' })),
    get: vi.fn(),
    cancel: vi.fn(),
    jobs: vi.fn(async () => []),
    ...overrides
  }
}

test('Home dispatches only after explicit submit and keeps room tasks read-only', async () => {
  $forumSelectedDestination.set('basilica')
  const api = fakeApi()
  render(<RoomTaskPanel api={api} />)

  await waitFor(() => expect(screen.getByRole('option', { name: 'caesar · codex' })).toBeTruthy())
  expect(api.start).not.toHaveBeenCalled()

  fireEvent.change(screen.getByRole('textbox', { name: 'Task for this room' }), { target: { value: 'Inspect the room wiring.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send read-only task' }))

  await waitFor(() => expect(api.start).toHaveBeenCalledWith({
    slot: 'caesar',
    agent_id: 'codex',
    task: 'Inspect the room wiring.',
    workspace: '/spqr/workspaces',
    context: "SPQR game unit: caesar/codex; location: Emperor's Court",
    access: 'read_only'
  }))
  expect(screen.getByLabelText('Agent result').textContent).toBe('Room reviewed.')
})

test('the task dock stays disabled when the bridge is offline', async () => {
  const api = fakeApi({ status: vi.fn(async () => ({ configDir: '/config', repo: '/spqr', daemonRunning: false, scriptFound: true, slots: ['caesar'] })) })
  render(<RoomTaskPanel api={api} />)

  await waitFor(() => expect(screen.getByText('Bridge offline')).toBeTruthy())
  expect((screen.getByRole('button', { name: 'Send read-only task' }) as HTMLButtonElement).disabled).toBe(true)
})

test('room task dock does not duplicate the Hermes conversations entry in the game menu', async () => {
  render(<RoomTaskPanel api={fakeApi()} />)

  await screen.findByRole('option', { name: 'caesar · codex' })
  expect(screen.queryByRole('button', { name: 'Hermes conversations' })).toBeNull()
})

test('the workflow stream opens a persisted task result', async () => {
  const previousJob = {
    slot: 'caesar',
    task_id: 'task-old',
    agent_id: 'codex',
    task: 'Review the Basilica route.',
    workspace: '/spqr/workspaces',
    access: 'read_only',
    created_at: 10,
    state: 'completed',
    terminal: true
  }

  const api = fakeApi({
    jobs: vi.fn(async () => [previousJob]),
    get: vi.fn(async () => ({ task_id: 'task-old', agent_id: 'codex', state: 'completed', terminal: true, result_text: 'Route is connected.' }))
  })

  render(<RoomTaskPanel api={api} />)

  const entry = await screen.findByRole('button', { name: /Review the Basilica route/ })
  fireEvent.click(entry)

  await waitFor(() => expect(api.get).toHaveBeenCalledWith({ slot: 'caesar', task_id: 'task-old' }))
  expect(screen.getByLabelText('Agent result').textContent).toBe('Route is connected.')
})
