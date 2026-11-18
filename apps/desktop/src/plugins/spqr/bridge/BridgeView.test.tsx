import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BridgeView } from './BridgeView'
import { registerBridgeLocales } from './i18n'
import type { BridgeApi, StoredJob } from './types'
import { assignWorkflowOccupant, createWorkflowLayout, plugWorkflowVine } from '../workflow/layout'
import { $workflowLayout, updateWorkflowLayout } from '../workflow/store'
import { WorkflowPane } from '../workflow/WorkflowPane'
import { EMPEROR_PERSONAS, type EmperorAction } from './emperors'
import { $everyoneChatDraft } from '../chat/everyone-draft'
import { $bridgeBotCreateRequested, requestBridgeBotCreation } from './bots'
import { RoomTaskPanel } from '../game/RoomTaskPanel'
import { $forumRoomTeams, resetForumRoomTeams, setForumRoomTeamMember } from '../game/room-policy'

const hostMocks = vi.hoisted(() => ({ revealPane: vi.fn(), raiseSpqrWindow: vi.fn() }))

vi.mock('@hermes/plugin-sdk', async () => {
  const button = await vi.importActual('@/components/ui/button')
  const input = await vi.importActual('@/components/ui/input')
  const textarea = await vi.importActual('@/components/ui/textarea')
  const i18n = await vi.importActual('@/i18n/plugin-i18n')

  return { ...button, ...input, ...textarea, ...i18n, host: { revealPane: hostMocks.revealPane } }
})
vi.mock('@/components/pane-shell/tree/spqr-floating-state', () => ({ raiseSpqrWindow: hostMocks.raiseSpqrWindow }))

let dispose: () => void
beforeEach(async () => {
  hostMocks.revealPane.mockClear()
  hostMocks.raiseSpqrWindow.mockClear()
  $everyoneChatDraft.set('')
  $bridgeBotCreateRequested.set(false)
  updateWorkflowLayout(() => createWorkflowLayout())
  const { registerPluginLocales } = await vi.importActual<{
    registerPluginLocales: (id: string, bundles: unknown) => () => void
  }>('@/i18n/plugin-i18n')

  dispose = registerBridgeLocales({ register: bundles => registerPluginLocales('spqr', bundles) })
})
afterEach(() => {
  cleanup()
  resetForumRoomTeams()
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
  const teams = structuredClone($forumRoomTeams.get())

  return {
    status: vi.fn(async () => ({ configDir: '/c', repo: '/r', daemonRunning, scriptFound: true, slots: ['caesar', 'codex'] })),
    setDaemonEnabled: vi.fn(async enabled => {
      daemonRunning = enabled

      return { configDir: '/c', repo: '/r', daemonRunning, scriptFound: true, slots: ['caesar', 'codex'] }
    }),
    agents: vi.fn(async (slot: string) => ({
      agents: [agent('claude'), agent('codex'), agent('omp', false)],
      max_timeout_seconds: 60
    })),
    forumRoomTeams: vi.fn(async () => structuredClone(teams)),
    setForumRoomTeamMember: vi.fn(async (roomId, member, allowed) => {
      const current = teams[roomId] ?? []
      const next = allowed
        ? [...current.filter(item => item.slot !== member.slot || item.agentId !== member.agentId), member]
        : current.filter(item => item.slot !== member.slot || item.agentId !== member.agentId)
      if (next.length) {teams[roomId] = next} else {delete teams[roomId]}
      return structuredClone(teams)
    }),
    start: vi.fn(async input => {
      jobs.unshift({ ...input, task_id: 't1', created_at: Date.now(), state: 'queued', terminal: false, access: 'read_only' })

      return { task_id: 't1', agent_id: input.agent_id, state: 'queued', terminal: false }
    }),
    startForumTask: vi.fn(async input => ({ task_id: 't1', agent_id: input.agent_id, state: 'queued', terminal: false })),
    get: vi.fn(async ({ task_id }) => ({ task_id, agent_id: 'claude', state: 'succeeded', terminal: true, result_text: '<b>plain</b>' })),
    cancel: vi.fn(async ({ task_id }) => ({ task_id, agent_id: 'claude', state: 'cancelled', terminal: true })),
    jobs: vi.fn(async () => [...jobs]),
    writeForumTopic: vi.fn(async () => ({ path: '/w/forum/t.md' }))
  }
}

function seedGraph() {
  let layout = createWorkflowLayout(4)
  layout = assignWorkflowOccupant(layout, 'delegator', { slot: 'caesar', agentId: 'claude' })
  layout = assignWorkflowOccupant(layout, 'position-2', { slot: 'caesar', agentId: 'codex' })
  layout = assignWorkflowOccupant(layout, 'position-3', { slot: 'caesar', agentId: 'omp' })
  layout = plugWorkflowVine(layout, 'to-2', 'delegator', 'position-2')
  layout = plugWorkflowVine(layout, 'to-3', 'delegator', 'position-3')
  updateWorkflowLayout(() => layout)
}

describe('bridge workflow graph', () => {
  beforeEach(() => { localStorage.clear(); seedGraph() })

  // The Body is the set of squares joined to the throne by a vine, in vine order.
  const linked = () =>
    Array.from(document.querySelectorAll('[data-throne-square][data-linked]')).map(el => el.getAttribute('data-throne-square'))

  it('renders the shared Delegator, positions, and vines', async () => {
    const api = fake()
    render(<BridgeView api={api} />)
    await waitFor(() => expect(linked()).toEqual(['position-2', 'position-3']))
    expect(document.querySelector('[data-throne-square="delegator"] strong')?.textContent).toBe('claude · caesar')
    expect(document.querySelectorAll('[data-throne-square]')).toHaveLength(4)
  })

  it('dispatches only to a direct Delegator target and remembers the workflow snapshot', async () => {
    const api = fake()
    render(<BridgeView api={api} />)
    await screen.findByText('Adiutor: codex · caesar')
    fireEvent.click(within(document.querySelector('[data-throne-square="position-2"]')!).getByRole('button', { name: 'Give task' }))
    fireEvent.change(within(screen.getByRole('region', { name: 'Task' })).getByPlaceholderText('Bounded instructions for the agent'), { target: { value: 'review it' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start task' }))
    await waitFor(() =>
      expect(api.start).toHaveBeenCalledWith(
        expect.objectContaining({
          slot: 'caesar',
          agent_id: 'codex',
          task: 'review it',
          workspace: '/r/workspaces',
          access: 'read_only',
        })
      )
    )
    expect(JSON.parse(localStorage.getItem('spqr-workflow:task-layouts:v2')!).t1.vines['to-2']).toBeDefined()
    expect(await screen.findByText('review it')).toBeTruthy()
  })

  it('publishes a Bridge dispatch immediately to the shared job list and Workflow stream', async () => {
    const api = fake()
    render(<><BridgeView api={api} /><RoomTaskPanel api={api} /></>)
    await screen.findByText('Adiutor: codex · caesar')
    fireEvent.click(within(document.querySelector('[data-throne-square="position-2"]')!).getByRole('button', { name: 'Give task' }))
    fireEvent.change(within(screen.getByRole('region', { name: 'Task' })).getByPlaceholderText('Bounded instructions for the agent'), { target: { value: 'shared visible task' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start task' }))

    expect(await within(screen.getByRole('region', { name: 'Jobs' })).findByText('shared visible task')).toBeTruthy()
    expect(await within(screen.getByRole('region', { name: 'Workflow stream' })).findByText('shared visible task')).toBeTruthy()
  })

  it('publishes a Colosseum dispatch immediately to the shared Workflow stream and Bridge jobs', async () => {
    setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'codex' }, true)
    const api = fake()
    render(<><BridgeView api={api} /><RoomTaskPanel api={api} /></>)
    await screen.findByRole('option', { name: 'caesar · codex' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Task for this room' }), { target: { value: 'room visible task' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send read-only task' }))

    expect(await within(screen.getByRole('region', { name: 'Workflow stream' })).findByText('room visible task')).toBeTruthy()
    expect(await within(screen.getByRole('region', { name: 'Jobs' })).findByText('room visible task')).toBeTruthy()
  })

  it('shows Bridge graph edits in the Workflow window immediately', async () => {
    render(<><BridgeView api={fake()} /><WorkflowPane api={fake()} /></>)
    await waitFor(() => expect((screen.getByLabelText('Adiutor II grapevine source') as HTMLSelectElement).value).toBe('delegator'))
    fireEvent.click(screen.getByRole('button', { name: 'Cut the vine to Adiutor II' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Cut the vine to Adiutor II' })[1]!)
    await waitFor(() => expect((screen.getByLabelText('Adiutor II grapevine source') as HTMLSelectElement).value).toBe(''))
    expect($workflowLayout.get().vines['to-2']).toBeUndefined()
  })

  it('adds a position and lets a saved SPQR bot occupy and dispatch from it', async () => {
    const api = fake()
    render(<BridgeView api={api} />)
    await screen.findByText('Adiutor: codex · caesar')
    fireEvent.click(screen.getByRole('button', { name: '+ Position' }))
    expect(screen.getByLabelText('Position 5 occupant')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Add agent' }))
    fireEvent.change(screen.getByLabelText('Bot name'), { target: { value: 'Careful Scribe' } })
    await screen.findByRole('option', { name: 'caesar · codex · enabled' })
    fireEvent.change(screen.getByLabelText('Bot base agent'), { target: { value: 'caesar\0codex' } })
    fireEvent.change(screen.getByLabelText('Bot default access'), { target: { value: 'write' } })
    fireEvent.change(screen.getByLabelText('Bot notes'), { target: { value: 'Keep the audit trail concise.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save bot' }))

    const chooser = screen.getByLabelText('Position 2 occupant') as HTMLSelectElement
    const botId = JSON.parse(localStorage.getItem('spqr-bridge:bots:v1')!)[0].id as string
    await waitFor(() => expect(Array.from(chooser.options).some(option => option.textContent?.includes('Careful Scribe'))).toBe(true))
    const botOption = Array.from(chooser.options).find(option => option.textContent?.includes('Careful Scribe'))!
    expect(botOption.value).toBe(`bot\0${botId}`)
    fireEvent.change(chooser, { target: { value: botOption.value } })
    await waitFor(() => expect($workflowLayout.get().positions['position-2']?.occupant?.botId).toBe(botId))
    fireEvent.click(within(document.querySelector('[data-throne-square="position-2"]')!).getByRole('button', { name: 'Give task' }))
    expect((screen.getByLabelText('Ask for write access (needs a grant)') as HTMLInputElement).checked).toBe(true)
    fireEvent.change(within(screen.getByRole('region', { name: 'Task' })).getByPlaceholderText('Bounded instructions for the agent'), { target: { value: 'review it' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start task' }))
    await waitFor(() => expect(api.start).toHaveBeenCalledWith(expect.objectContaining({
      slot: 'caesar', agent_id: 'codex', access: 'write', context: expect.stringContaining('Keep the audit trail concise.')
    })))
    expect(localStorage.getItem('spqr-bridge:bots:v1')).toContain('Careful Scribe')
  })

  it('opens the SPQR bot form when Party requested it before the Bridge mounted', async () => {
    requestBridgeBotCreation()
    render(<BridgeView api={fake()} />)

    expect(await screen.findByLabelText('Bot name')).toBeTruthy()
    await screen.findByRole('option', { name: 'caesar · codex · enabled' })
    expect($bridgeBotCreateRequested.get()).toBe(false)
  })

  it('maps every emperor signature action to its honest preparation or reveal', async () => {
    const cases: Array<{ action: EmperorAction; expectedText?: string; reveal?: string; jobs?: boolean }> = [
      { action: 'tend-library', expectedText: 'Tend the Library of Alexandria', reveal: 'spqr:chats' },
      { action: 'ask-feynman', reveal: 'spqr:feynman' },
      { action: 'convene-curia', expectedText: 'Colosseum Podium' },
      { action: 'hold-hearing', expectedText: 'Colosseum Pulvinar' },
      { action: 'audit-records', expectedText: 'Colosseum Armamentarium' },
      { action: 'dispatch-legion', expectedText: 'Colosseum Hypogeum' },
      { action: 'rest-in-gardens', jobs: true },
      { action: 'group-address', reveal: 'everyone' }
    ]

    for (const item of cases) {
      cleanup()
      localStorage.clear()
      seedGraph()
      const persona = Object.values(EMPEROR_PERSONAS).find(candidate => candidate.signatureOptions.some(option => option.action === item.action))!
      const option = persona.signatureOptions.find(candidate => candidate.action === item.action)!
      localStorage.setItem('spqr-bridge:emperor:v1', persona.id)
      const activeJob: StoredJob = { slot: 'caesar', task_id: 'live-1', agent_id: 'claude', task: 'in progress', workspace: '/r', access: 'read_only', created_at: Date.now(), state: 'running', terminal: false }
      render(<BridgeView api={fake(item.jobs ? [activeJob] : [])} />)
      fireEvent.click(await screen.findByRole('button', { name: option.label }))

      if (item.expectedText) {
        const draft = within(screen.getByRole('region', { name: 'Task' })).getByPlaceholderText('Bounded instructions for the agent') as HTMLTextAreaElement
        await waitFor(() => expect(draft.value).toContain(item.expectedText))
      }
      if (item.action === 'dispatch-legion') {
        expect(screen.getByRole('group', { name: 'Vined Delegator targets' }).querySelectorAll('input:checked')).toHaveLength(2)
      }
      if (item.reveal) {
        expect(hostMocks.revealPane).toHaveBeenCalledWith(item.reveal)
        expect(hostMocks.raiseSpqrWindow).toHaveBeenCalledWith(item.reveal)
      }
      if (item.action === 'group-address') {expect($everyoneChatDraft.get()).toContain('Address the Forum')}
      if (item.jobs) {
        expect(document.querySelector('.bridge-jobs')?.getAttribute('data-emperor-focus')).toBe('true')
        expect(document.querySelector('.bridge-jobs li[data-emperor-focus]')?.textContent).toContain('in progress')
        expect(within(document.querySelector('.bridge-jobs li')!).getByRole('button', { name: 'Cancel' })).toBeTruthy()
      }
    }
  })

  it('shows a null-action option as the emperor line without triggering a room action', async () => {
    localStorage.setItem('spqr-bridge:emperor:v1', 'augustus')
    render(<BridgeView api={fake()} />)
    const option = EMPEROR_PERSONAS.augustus.signatureOptions.find(candidate => candidate.action === null)!
    fireEvent.click(await screen.findByRole('button', { name: option.label }))
    expect(document.querySelector('.bridge-emperor-line')?.textContent).toBe(option.offer)
    expect(hostMocks.revealPane).not.toHaveBeenCalled()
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

  it('lets the user stop the shared daemon and clears its safety warning', async () => {
    const api = fake()
    render(<BridgeView api={api} />)

    expect((await screen.findByRole('note')).textContent).toContain('interrupts active SPQR jobs')
    fireEvent.click(screen.getByRole('button', { name: 'Turn bridge off' }))

    await waitFor(() => expect(api.setDaemonEnabled).toHaveBeenCalledWith(false))
    expect(await screen.findByText(/Bridge daemon not running/)).toBeTruthy()
    expect(screen.queryByRole('note')).toBeNull()
  })
})
