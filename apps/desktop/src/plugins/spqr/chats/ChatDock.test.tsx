// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { BridgeApi } from '../bridge/types'

import { ChatDock } from './ChatDock'
import { $dockChats } from './store'

function api(): BridgeApi {
  return {
    status: vi.fn(async () => ({ configDir: '', repo: '/repo', daemonRunning: true, scriptFound: true, slots: ['caesar'], defaultWorkspace: '/repo/workspaces' })),
    agents: vi.fn(async () => ({
      agents: [
        { id: 'codex', adapter: 'test', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] },
        { id: 'omp', adapter: 'test', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] }
      ],
      max_timeout_seconds: 10
    })),
    setDaemonEnabled: vi.fn(),
    forumRoomTeams: vi.fn(),
    setForumRoomTeamMember: vi.fn(),
    start: vi.fn(async input => ({ task_id: `task-${input.agent_id}`, agent_id: input.agent_id, state: 'queued', terminal: false })),
    startForumTask: vi.fn(),
    get: vi.fn(),
    cancel: vi.fn(),
    jobs: vi.fn()
  } as unknown as BridgeApi
}

beforeEach(() => {
  localStorage.clear()
  $dockChats.set({ group: [], individual: {} })
})
afterEach(cleanup)

test('one room message starts a read-only task for every enabled member', async () => {
  const bridge = api()

  render(<ChatDock api={bridge} />)

  await screen.findByRole('button', { name: 'caesar · codex chat' })
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'survey the wall' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

  await waitFor(() => expect(bridge.start).toHaveBeenCalledTimes(2))
  expect(bridge.start).toHaveBeenCalledWith(expect.objectContaining({ slot: 'caesar', agent_id: 'codex', workspace: '/repo/workspaces', access: 'read_only' }))
  expect(await screen.findByText('survey the wall')).toBeTruthy()
  expect((await screen.findAllByText('Working…')).length).toBeGreaterThan(0)
})

test('a focused individual chat addresses only that member', async () => {
  const bridge = api()

  render(<ChatDock api={bridge} />)
  fireEvent.click(await screen.findByRole('button', { name: 'caesar · omp chat' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'hold the gate' } })
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message' }), { key: 'Enter' })

  await waitFor(() => expect(bridge.start).toHaveBeenCalledTimes(1))
  expect(bridge.start).toHaveBeenCalledWith(expect.objectContaining({ agent_id: 'omp' }))
})

test('refuses to dispatch while the Bridge is off', async () => {
  const bridge = api()

  bridge.status = vi.fn(async () => ({ configDir: '', repo: '/repo', daemonRunning: false, scriptFound: true, slots: ['caesar'] }))

  render(<ChatDock api={bridge} />)
  await screen.findByRole('button', { name: 'caesar · codex chat' })
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'anyone home' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(bridge.start).not.toHaveBeenCalled()
})
