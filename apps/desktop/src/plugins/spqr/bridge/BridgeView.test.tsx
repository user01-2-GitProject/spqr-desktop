import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BridgeView } from './BridgeView'
import { registerBridgeLocales } from './i18n'
import type { BridgeApi, StoredJob } from './types'

vi.mock('@hermes/plugin-sdk', async () => {
  const button = await vi.importActual('@/components/ui/button')
  const input = await vi.importActual('@/components/ui/input')
  const textarea = await vi.importActual('@/components/ui/textarea')
  const i18n = await vi.importActual('@/i18n/plugin-i18n')

  return { ...button, ...input, ...textarea, ...i18n }
})

let dispose: () => void
beforeEach(async () => {
  const { registerPluginLocales } = await vi.importActual<{
    registerPluginLocales: (id: string, bundles: unknown) => () => void
  }>('@/i18n/plugin-i18n')

  dispose = registerBridgeLocales({ register: bundles => registerPluginLocales('spqr', bundles) })
})
afterEach(() => {
  cleanup()
  dispose()
  vi.restoreAllMocks()
})

const agent = (id: string, enabled = true) => ({
  id,
  adapter: id,
  enabled,
  access_modes: ['read_only'],
  write_possible_with_grant: false,
  description: id,
  limitations: []
})

function fake(jobs: StoredJob[] = []): BridgeApi {
  return {
    status: vi.fn(async () => ({ configDir: '/c', repo: '/r', daemonRunning: true, scriptFound: true, slots: ['caesar', 'codex'] })),
    agents: vi.fn(async (slot: string) => ({
      agents: slot === 'caesar' ? [agent('claude')] : [agent('omp', false), agent('claude')],
      max_timeout_seconds: 60
    })),
    start: vi.fn(async input => {
      jobs.unshift({ ...input, task_id: 't1', created_at: Date.now(), state: 'queued', terminal: false, access: 'read_only' })

      return { task_id: 't1', agent_id: input.agent_id, state: 'queued', terminal: false }
    }),
    get: vi.fn(async ({ task_id }) => ({ task_id, agent_id: 'claude', state: 'succeeded', terminal: true, result_text: '<b>plain</b>' })),
    cancel: vi.fn(async ({ task_id }) => ({ task_id, agent_id: 'claude', state: 'cancelled', terminal: true })),
    jobs: vi.fn(async () => [...jobs])
  }
}

describe('bridge page', () => {
  it('shows every slot with the agents it may task', async () => {
    render(<BridgeView api={fake()} />)
    expect(await screen.findByRole('heading', { name: 'caesar' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'codex' })).toBeTruthy()
    await waitFor(() => expect(screen.getAllByText('disabled').length).toBeGreaterThan(0))
  })

  it('delegates from the chosen slot and lists the job', async () => {
    const api = fake()
    render(<BridgeView api={api} />)
    await screen.findByRole('heading', { name: 'codex' })
    fireEvent.change(screen.getByLabelText('From slot'), { target: { value: 'codex' } })
    // The disabled agent is skipped; the first ready one is picked.
    await waitFor(() => expect((screen.getByLabelText('To agent') as HTMLSelectElement).value).toBe('claude'))
    fireEvent.change(screen.getByPlaceholderText('Bounded instructions for the agent'), { target: { value: 'review it' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start task' }))
    await waitFor(() =>
      expect(api.start).toHaveBeenCalledWith(
        expect.objectContaining({ slot: 'codex', agent_id: 'claude', task: 'review it', workspace: '/r/workspaces', access: 'read_only' })
      )
    )
    expect(await screen.findByText('review it')).toBeTruthy()
  })

  it('renders agent output as plain text', async () => {
    const job: StoredJob = { slot: 'caesar', task_id: 't9', agent_id: 'claude', task: 'go', workspace: '/w', access: 'read_only', created_at: Date.now(), state: 'succeeded', terminal: true }
    const { container } = render(<BridgeView api={fake([job])} />)
    fireEvent.click(await screen.findByText('go'))
    expect(await screen.findByText('<b>plain</b>')).toBeTruthy()
    expect(container.querySelector('b')).toBeNull()
  })

  it('says how to start the daemon when it is down', async () => {
    const api = fake()
    api.status = vi.fn(async () => ({ configDir: '/c', repo: '/r', daemonRunning: false, scriptFound: true, slots: ['caesar'] }))
    render(<BridgeView api={api} />)
    expect(await screen.findByText(/systemctl --user start spqr-bridge/)).toBeTruthy()
    expect(api.agents).not.toHaveBeenCalled()
  })
})
