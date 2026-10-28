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
  let daemonRunning = true

  return {
    status: vi.fn(async () => ({ configDir: '/c', repo: '/r', daemonRunning, scriptFound: true, slots: ['caesar', 'codex'] })),
    setDaemonEnabled: vi.fn(async enabled => {
      daemonRunning = enabled

      return { configDir: '/c', repo: '/r', daemonRunning, scriptFound: true, slots: ['caesar', 'codex'] }
    }),
    agents: vi.fn(async (slot: string) => ({
      agents: slot === 'caesar' ? [agent('claude')] : [agent('omp', false), agent('claude')],
      max_timeout_seconds: 60
    })),
    forumRoomTeams: vi.fn(async () => ({})),
    setForumRoomTeamMember: vi.fn(async () => ({})),
    start: vi.fn(async input => {
      jobs.unshift({ ...input, task_id: 't1', created_at: Date.now(), state: 'queued', terminal: false, access: 'read_only' })

      return { task_id: 't1', agent_id: input.agent_id, state: 'queued', terminal: false }
    }),
    startForumTask: vi.fn(async input => ({ task_id: 't1', agent_id: input.agent_id, state: 'queued', terminal: false })),
    get: vi.fn(async ({ task_id }) => ({ task_id, agent_id: 'claude', state: 'succeeded', terminal: true, result_text: '<b>plain</b>' })),
    cancel: vi.fn(async ({ task_id }) => ({ task_id, agent_id: 'claude', state: 'cancelled', terminal: true })),
    jobs: vi.fn(async () => [...jobs])
  }
}

// The Brain menu fills in once the bridge status arrives; pick only after its options exist.
async function pickBrain(slot: string) {
  await screen.findByRole('option', { name: slot })
  fireEvent.change(screen.getByLabelText('Brain'), { target: { value: slot } })
}

describe('bridge hierarchy', () => {
  beforeEach(() => localStorage.clear())

  // The Body is the set of squares joined to the throne by a vine, in vine order.
  const linked = () =>
    Array.from(document.querySelectorAll('[data-throne-square][data-linked]')).map(el => el.getAttribute('data-throne-square'))

  it('puts the Brain on top and fills the Body with what it may task, ready first', async () => {
    const api = fake()
    render(<BridgeView api={api} />)
    await waitFor(() => expect((screen.getByLabelText('Brain') as HTMLSelectElement).value).toBe('caesar'))
    await pickBrain('codex')
    await waitFor(() => expect(linked()).toEqual(['claude', 'omp']))
    expect(screen.getAllByText('disabled').length).toBe(1)
  })

  it('delegates from the Brain to a joined square, in the emperor\'s voice', async () => {
    const api = fake()
    render(<BridgeView api={api} />)
    await pickBrain('codex')
    await waitFor(() => expect(linked()).toEqual(['claude', 'omp']))
    fireEvent.change(screen.getByLabelText('Emperor'), { target: { value: 'marcus-aurelius' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Give task' })[0])
    fireEvent.change(screen.getByPlaceholderText('Bounded instructions for the agent'), { target: { value: 'review it' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start task' }))
    await waitFor(() =>
      expect(api.start).toHaveBeenCalledWith(
        expect.objectContaining({
          slot: 'codex',
          agent_id: 'claude',
          task: 'review it',
          workspace: '/r/workspaces',
          access: 'read_only',
          context: expect.stringContaining('Marcus Aurelius')
        })
      )
    )
    expect(await screen.findByText('review it')).toBeTruthy()
  })

  it('cuts a vine, remembers it, and plants a new one by dragging', async () => {
    const first = render(<BridgeView api={fake()} />)
    await pickBrain('codex')
    await waitFor(() => expect(linked()).toEqual(['claude', 'omp']))
    fireEvent.click(screen.getByRole('button', { name: 'Cut the vine to claude' }))
    await waitFor(() => expect(linked()).toEqual(['omp']))
    first.unmount()

    render(<BridgeView api={fake()} />)
    await waitFor(() => expect((screen.getByLabelText('Brain') as HTMLSelectElement).value).toBe('codex'))
    await waitFor(() => expect(linked()).toEqual(['omp']))

    // jsdom has no hit-testing: point the drop at claude's square.
    const square = document.querySelector('[data-throne-square="claude"]')!
    document.elementsFromPoint = () => [square]
    fireEvent.pointerDown(document.querySelector('.throne-port')!, { pointerId: 1 })
    fireEvent.pointerUp(document.querySelector('.throne-stage')!, { pointerId: 1 })
    await waitFor(() => expect(linked()).toEqual(['omp', 'claude']))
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
