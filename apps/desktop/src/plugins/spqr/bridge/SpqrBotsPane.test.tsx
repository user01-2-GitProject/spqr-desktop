import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HermesOnly } from '@/components/spqr/hermes-only'
import { $hermesConnected } from '@/store/spqr-engine'

import { assignWorkflowOccupant, createWorkflowLayout } from '../workflow/layout'
import { $workflowLayout, updateWorkflowLayout } from '../workflow/store'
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

// Jimmy (2026-11-19): "bots - does nothing" — the window only said "Bots needs Hermes".
describe('Bots window without Hermes', () => {
  it('shows SPQR bots instead of the Hermes notice', () => {
    $hermesConnected.set(false)
    render(<HermesOnly fallback={<p>SPQR bots here</p>} what="Bots"><p>Hermes bots</p></HermesOnly>)

    expect(screen.getByText('SPQR bots here')).toBeTruthy()
    expect(screen.queryByText('Bots needs Hermes')).toBeNull()
  })

  it('creates a bot the Praetorium can use, and deleting it frees its tile', async () => {
    render(<SpqrBotsPane api={fake()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'New bot' }))
    fireEvent.change(screen.getByLabelText('Bot name'), { target: { value: 'Scribe' } })
    await waitFor(() => expect(screen.getByRole('option', { name: 'puq' })).toBeTruthy())
    fireEvent.change(screen.getByLabelText('Bot base agent'), { target: { value: 'caesar\0puq' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save bot' }))

    const [bot] = loadBridgeBots()
    expect(bot).toMatchObject({ name: 'Scribe', agentId: 'puq', slot: 'caesar' })
    expect(localStorage.getItem(BRIDGE_BOTS_KEY)).toContain('Scribe')

    act(() => updateWorkflowLayout(current => assignWorkflowOccupant(current, 'delegator', { slot: 'caesar', agentId: 'puq', botId: bot!.id })))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    expect(loadBridgeBots()).toEqual([])
    expect($workflowLayout.get().positions.delegator?.occupant ?? null).toBeNull()
  })
})
