import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { assignWorkflowOccupant, createWorkflowLayout } from '../workflow/layout'
import { $workflowLayout, updateWorkflowLayout } from '../workflow/store'

import { saveBotsFreeingTiles } from './bot-store'
import { BRIDGE_BOTS_KEY, loadBridgeBots } from './bots'
import { loadSpqrRoster } from './roster'
import { SpqrBotsPane } from './SpqrBotsPane'
import type { BridgeApi } from './types'

const agent = (id: string) => ({ id, adapter: id, enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] })

function fake(): BridgeApi {
  return {
    status: vi.fn(async () => ({ configDir: '/c', repo: '/r', daemonRunning: true, scriptFound: true, slots: ['caesar'] })),
    agents: vi.fn(async () => ({ agents: [agent('codex'), agent('puq')], max_timeout_seconds: 60 }))
  } as unknown as BridgeApi
}

beforeEach(async () => {
  localStorage.clear()
  $workflowLayout.set(createWorkflowLayout())
  await loadSpqrRoster(fake(), true)
})

afterEach(cleanup)

describe('Recruits in the Party', () => {
  it('creates a recruit the Praetorium can use, and deleting it frees its tile', async () => {
    render(<SpqrBotsPane api={fake()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Create recruit' }))
    fireEvent.change(screen.getByLabelText('Recruit name'), { target: { value: 'Scribe' } })
    await waitFor(() => expect(screen.getByRole('option', { name: 'puq' })).toBeTruthy())
    fireEvent.change(screen.getByLabelText('Recruit base agent'), { target: { value: 'caesar\0puq' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save recruit' }))

    const [bot] = loadBridgeBots()
    expect(bot).toMatchObject({ name: 'Scribe', agentId: 'puq', slot: 'caesar' })
    expect(localStorage.getItem(BRIDGE_BOTS_KEY)).toContain('Scribe')

    act(() => updateWorkflowLayout(current => assignWorkflowOccupant(current, 'delegator', { slot: 'caesar', agentId: 'puq', botId: bot!.id })))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    expect(loadBridgeBots()).toEqual([])
    expect($workflowLayout.get().positions.delegator?.occupant ?? null).toBeNull()
  })

  it('closes the edit form when the recruit is deleted elsewhere, so saving cannot bring it back', async () => {
    saveBotsFreeingTiles([{ id: 'scribe', name: 'Scribe', slot: 'caesar', agentId: 'puq', notes: '', defaultAccess: 'read_only' }])
    render(<SpqrBotsPane api={fake()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    expect(screen.getByRole('button', { name: 'Save recruit' })).toBeTruthy()

    act(() => saveBotsFreeingTiles([]))

    expect(screen.queryByRole('button', { name: 'Save recruit' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Create recruit' })).toBeTruthy()
  })
})
