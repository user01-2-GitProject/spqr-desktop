import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $everyoneChatDraft } from '../chat/everyone-draft'
import { $forumRoomTeams, resetForumRoomTeams } from '../game/room-policy'
import { $workflowDelegations } from '../workflow/delegation'
import { assignWorkflowOccupant, createWorkflowLayout, plugWorkflowVine } from '../workflow/layout'
import { $workflowLayout, updateWorkflowLayout } from '../workflow/store'

import { $bridgeBotCreateRequested, requestBridgeBotCreation } from './bots'
import { BotsDrawer } from './BotsDrawer'
import { EMPEROR_PERSONAS, type EmperorAction } from './emperors'
import { registerBridgeLocales } from './i18n'
import { Praetorium } from './Praetorium'
import { loadSpqrRoster } from './roster'
import type { BridgeApi, StoredJob } from './types'

const hostMocks = vi.hoisted(() => ({ revealPane: vi.fn(), raiseSpqrWindow: vi.fn() }))

vi.mock('@hermes/plugin-sdk', async () => {
  const button = await vi.importActual('@/components/ui/button')
  const input = await vi.importActual('@/components/ui/input')
  const textarea = await vi.importActual('@/components/ui/textarea')
  const i18n = await vi.importActual('@/i18n/plugin-i18n')

  return { ...button, ...input, ...textarea, ...i18n, Tip: ({ children }: { children: unknown }) => children, host: { revealPane: hostMocks.revealPane }, raiseSpqrWindow: hostMocks.raiseSpqrWindow }
})

let dispose: () => void
beforeEach(async () => {
  hostMocks.revealPane.mockClear()
  hostMocks.raiseSpqrWindow.mockClear()
  $everyoneChatDraft.set('')
  $bridgeBotCreateRequested.set(false)
  $workflowDelegations.set([])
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

const order = () => screen.getByRole('textbox', { name: 'Order' })
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Give order' }))

describe('Praetorium', () => {
  beforeEach(() => { localStorage.clear(); seedGraph() })

  it('shows one chart with each tile holding its agent', async () => {
    render(<Praetorium api={fake()} />)
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'Legatus agent' }) as HTMLSelectElement).value).toBe('agent\0caesar\0claude'))
    expect((screen.getByRole('combobox', { name: 'Adiutor II agent' }) as HTMLSelectElement).value).toBe('agent\0caesar\0codex')
    expect(document.querySelectorAll('[data-throne-square]')).toHaveLength(4)
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
  })

  it('says in the job list that it could not be read, instead of looking like no jobs', async () => {
    const api = fake()
    api.unreadJobSlots = vi.fn(async () => ['caesar'])
    render(<Praetorium api={api} />)
    const jobs = screen.getByRole('region', { name: 'Jobs' })

    expect((await within(jobs).findByRole('alert')).textContent).toBe('SPQR could not read the job list from Rubicon. The jobs shown may be out of date.')
    expect(within(jobs).queryByText('Orders you give show up here.')).toBeNull()
  })

  it('does not claim to be connecting when Rubicon refuses the slot', async () => {
    const api = fake()
    vi.mocked(api.agents).mockRejectedValue(new Error('expired token'))
    render(<Praetorium api={api} />)

    expect(await screen.findByText(/Rubicon does not accept the token of this slot/)).toBeTruthy()
    expect(screen.queryByText('Connecting…')).toBeNull()
  })

  it('assigns an agent from a tile and adds or removes Adiutors', async () => {
    render(<Praetorium api={fake()} />)
    await screen.findAllByRole('option', { name: 'omp (unavailable)' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Adiutor IV agent' }), { target: { value: 'agent\0caesar\0claude' } })
    expect($workflowLayout.get().positions['position-4']?.occupant).toEqual({ slot: 'caesar', agentId: 'claude' })
    fireEvent.click(screen.getByRole('button', { name: '+ Adiutor' }))
    expect(screen.getByRole('combobox', { name: 'Adiutor V agent' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Adiutor V' }))
    expect(screen.queryByRole('combobox', { name: 'Adiutor V agent' })).toBeNull()
  })

  it('gives the Legatus an order that travels its grapevines', async () => {
    const api = fake()
    render(<Praetorium api={api} />)
    expect(await screen.findByText(/Goes first to Adiutor II \(codex\), Adiutor III \(omp\); claude combines their reports\./)).toBeTruthy()
    fireEvent.change(order(), { target: { value: 'Plan it' } })
    send()
    // omp is unavailable, so its step fails; codex is asked first.
    await waitFor(() => expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ agent_id: 'codex', task: expect.stringContaining('Plan it'), workspace: '/r/workspaces', access: 'read_only' })))
  })

  it('says which agent on the chart is off and where to turn it on', async () => {
    const api = fake()
    const answer = await api.agents('caesar')
    vi.mocked(api.agents).mockResolvedValue({ ...answer, agents: answer.agents.map(item => item.enabled ? item : { ...item, status: 'off' as const }) })
    render(<Praetorium api={api} />)

    expect(await screen.findByText(/^omp is off\. Turn it on in Party\. Goes first to Adiutor II/)).toBeTruthy()
    expect(screen.getAllByRole('option', { name: 'omp (off)' }).length).toBeGreaterThan(0)
  })

  it('says that a bot stands on an agent that is off', () => {
    const puq = { ...agent('puq', false), slot: 'caesar', status: 'off' as const }
    render(<BotsDrawer agents={[puq]} bots={[{ id: 'b', name: 'Scribe', agentId: 'puq', slot: 'caesar', notes: '', defaultAccess: 'read_only' }]} onChange={vi.fn()} slot="caesar" />)

    expect(screen.getByText('puq is off. Turn it on in Party.')).toBeTruthy()
  })

  it('a clicked tile becomes the order target; the order goes to that agent', async () => {
    const api = fake()
    render(<Praetorium api={api} />)
    await screen.findByRole('option', { name: 'Adiutor II · codex' })
    const tile = document.querySelector('[data-throne-square="position-2"]')!
    fireEvent.pointerDown(tile, { pointerId: 1, clientX: 5, clientY: 5 })
    fireEvent.pointerUp(document.querySelector('.throne-stage')!, { pointerId: 1, clientX: 5, clientY: 5 })
    expect((screen.getByRole('combobox', { name: 'Order goes to' }) as HTMLSelectElement).value).toBe('position-2')
    fireEvent.change(order(), { target: { value: 'review it' } })
    send()
    await waitFor(() => expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ slot: 'caesar', agent_id: 'codex', task: 'review it' })))
    expect(JSON.parse(localStorage.getItem('spqr-workflow:task-layouts:v2')!).t1.vines['to-2']).toBeDefined()
    expect(await within(screen.getByRole('region', { name: 'Jobs' })).findByText('review it')).toBeTruthy()
  })

  it('only offers positions the Legatus reaches, and says when the Legatus is empty', async () => {
    render(<Praetorium api={fake()} />)
    const to = await screen.findByRole('combobox', { name: 'Order goes to' })
    await waitFor(() => expect(Array.from((to as HTMLSelectElement).options).map(o => o.textContent)).toEqual(['Legatus · claude', 'Adiutor II · codex', 'Adiutor III · omp']))
    updateWorkflowLayout(current => assignWorkflowOccupant(current, 'delegator', null))
    expect(await screen.findByText('Put an agent on the Legatus tile to give orders.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Give order' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps the working folder, grant and write access under More options', async () => {
    render(<Praetorium api={fake()} />)
    await screen.findByRole('combobox', { name: 'Order goes to' })
    expect(screen.queryByLabelText('Working folder (absolute path)')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /More options/ }))
    await waitFor(() => expect((screen.getByLabelText('Working folder (absolute path)') as HTMLInputElement).value).toBe('/r/workspaces'))
    expect(screen.getByLabelText('Ask for write access (needs a grant)')).toBeTruthy()
  })

  it('a saved SPQR bot can hold a tile and its order carries the bot notes and access', async () => {
    const api = fake()
    render(<Praetorium api={api} />)
    await screen.findByRole('option', { name: 'Adiutor II · codex' })
    fireEvent.click(screen.getByRole('button', { name: 'Bots' }))
    fireEvent.click(screen.getByRole('button', { name: 'New bot' }))
    fireEvent.change(screen.getByLabelText('Bot name'), { target: { value: 'Careful Scribe' } })
    fireEvent.change(screen.getByLabelText('Bot base agent'), { target: { value: 'caesar\0codex' } })
    fireEvent.change(screen.getByLabelText('Bot default access'), { target: { value: 'write' } })
    fireEvent.change(screen.getByLabelText('Bot notes'), { target: { value: 'Keep the audit trail concise.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save bot' }))

    const botId = JSON.parse(localStorage.getItem('spqr-bridge:bots:v1')!)[0].id as string
    fireEvent.change(await screen.findByRole('combobox', { name: 'Adiutor II agent' }), { target: { value: `bot\0${botId}` } })
    await waitFor(() => expect($workflowLayout.get().positions['position-2']?.occupant?.botId).toBe(botId))
    fireEvent.change(screen.getByRole('combobox', { name: 'Order goes to' }), { target: { value: 'position-2' } })
    fireEvent.click(screen.getByRole('button', { name: /More options/ }))
    expect((screen.getByLabelText('Ask for write access (needs a grant)') as HTMLInputElement).checked).toBe(true)
    fireEvent.change(order(), { target: { value: 'review it' } })
    send()
    await waitFor(() => expect(api.start).toHaveBeenCalledWith(expect.objectContaining({
      slot: 'caesar', agent_id: 'codex', access: 'write', context: expect.stringContaining('Keep the audit trail concise.')
    })))
  })

  it('clears every tile occupied by a deleted bot', async () => {
    render(<Praetorium api={fake()} />)
    await screen.findByRole('option', { name: 'Adiutor II · codex' })
    fireEvent.click(screen.getByRole('button', { name: 'Bots' }))
    fireEvent.click(screen.getByRole('button', { name: 'New bot' }))
    fireEvent.change(screen.getByLabelText('Bot name'), { target: { value: 'Temporary Bot' } })
    fireEvent.change(screen.getByLabelText('Bot base agent'), { target: { value: 'caesar\0codex' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save bot' }))

    const botId = JSON.parse(localStorage.getItem('spqr-bridge:bots:v1')!)[0].id as string
    fireEvent.change(screen.getByRole('combobox', { name: 'Legatus agent' }), { target: { value: `bot\0${botId}` } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Adiutor II agent' }), { target: { value: `bot\0${botId}` } })
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect($workflowLayout.get().positions.delegator?.occupant).toBeNull())
    expect($workflowLayout.get().positions['position-2']?.occupant).toBeNull()
    expect((screen.getByRole('button', { name: 'Give order' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps a manual write choice across a roster refresh', async () => {
    const api = fake()
    render(<Praetorium api={api} />)
    await screen.findByRole('option', { name: 'Adiutor II · codex' })
    fireEvent.click(screen.getByRole('button', { name: 'Bots' }))
    fireEvent.click(screen.getByRole('button', { name: 'New bot' }))
    fireEvent.change(screen.getByLabelText('Bot name'), { target: { value: 'Read Bot' } })
    fireEvent.change(screen.getByLabelText('Bot base agent'), { target: { value: 'caesar\0codex' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save bot' }))

    const botId = JSON.parse(localStorage.getItem('spqr-bridge:bots:v1')!)[0].id as string
    fireEvent.change(screen.getByRole('combobox', { name: 'Adiutor II agent' }), { target: { value: `bot\0${botId}` } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Order goes to' }), { target: { value: 'position-2' } })
    fireEvent.click(screen.getByRole('button', { name: /More options/ }))
    const write = screen.getByLabelText('Ask for write access (needs a grant)') as HTMLInputElement
    fireEvent.click(write)
    expect(write.checked).toBe(true)

    // Let the refreshed roster render and its effects run before checking.
    await act(async () => {
      await loadSpqrRoster(api, true)
      await new Promise(resolve => setTimeout(resolve, 0))
    })

    expect(write.checked).toBe(true)
  })

  it('opens the bot form when Party asked for one before the window mounted', async () => {
    requestBridgeBotCreation()
    render(<Praetorium api={fake()} />)

    expect(await screen.findByLabelText('Bot name')).toBeTruthy()
    expect($bridgeBotCreateRequested.get()).toBe(false)
  })

  it('maps every emperor suggestion to its honest preparation or reveal', async () => {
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
      render(<Praetorium api={fake(item.jobs ? [activeJob] : [])} />)
      await screen.findByRole('option', { name: 'Adiutor II · codex' })
      fireEvent.click(await screen.findByRole('button', { name: option.label }))

      if (item.expectedText) {await waitFor(() => expect((order() as HTMLTextAreaElement).value).toContain(item.expectedText))}
      if (item.action === 'dispatch-legion') {
        // Only available Adiutors are chosen (omp is unavailable).
        expect(screen.getByRole('group', { name: 'Adiutors under the Legatus' }).querySelectorAll('input:checked')).toHaveLength(1)
        expect(screen.getByRole('button', { name: 'Send 1 separate orders' })).toBeTruthy()
      }
      if (item.reveal) {
        expect(hostMocks.revealPane).toHaveBeenCalledWith(item.reveal)
        expect(hostMocks.raiseSpqrWindow).toHaveBeenCalledWith(item.reveal)
      }
      if (item.action === 'group-address') {expect($everyoneChatDraft.get()).toContain('Address the Forum')}
      if (item.jobs) {
        await waitFor(() => expect(document.querySelector('.bridge-jobs li[data-emperor-focus]')?.textContent).toContain('in progress'))
        expect(within(document.querySelector('.bridge-jobs li')!).getByRole('button', { name: 'Cancel' })).toBeTruthy()
      }
    }
  })

  it('picks up a job started outside SPQR while it is open, without claiming its task or access', async () => {
    vi.useFakeTimers()

    try {
      const jobs: StoredJob[] = []
      render(<Praetorium api={fake(jobs)} />)
      await act(() => vi.advanceTimersByTimeAsync(100))
      jobs.push({ slot: 'caesar', task_id: 'outside', agent_id: 'codex', task: '', workspace: '', access: 'unknown', created_at: Date.now(), state: 'succeeded', terminal: true })
      await act(() => vi.advanceTimersByTimeAsync(15_000))

      expect(within(screen.getByRole('region', { name: 'Jobs' })).getByText('Started outside SPQR Desktop · access unknown')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders agent output as plain text', async () => {
    const job: StoredJob = { slot: 'caesar', task_id: 't9', agent_id: 'claude', task: 'go', workspace: '/w', access: 'read_only', created_at: Date.now(), state: 'succeeded', terminal: true }
    const { container } = render(<Praetorium api={fake([job])} />)
    fireEvent.click(await screen.findByText('go'))
    expect(await screen.findByText('<b>plain</b>')).toBeTruthy()
    expect(container.querySelector('b')).toBeNull()
  })

  it('calls the bridge Rubicon and says how to start it when it is down', async () => {
    const api = fake()
    api.status = vi.fn(async () => ({ configDir: '/c', repo: '/r', daemonRunning: false, scriptFound: true, slots: ['caesar'] }))
    render(<Praetorium api={api} />)
    expect(await screen.findByText(/Rubicon is not running.*systemctl --user start spqr-bridge/)).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: 'Speaking as' })).toBeNull()
  })

  it('asks before turning Rubicon off, and can be talked out of it', async () => {
    const api = fake()
    render(<Praetorium api={api} />)
    expect(await screen.findByText('Rubicon running')).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Speaking as' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Turn Rubicon off' }))
    expect(screen.getByRole('alertdialog').textContent).toContain('interrupts every running SPQR job')
    fireEvent.click(screen.getByRole('button', { name: 'Keep it running' }))
    expect(api.setDaemonEnabled).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Turn Rubicon off' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Turn Rubicon off' }))
    await waitFor(() => expect(api.setDaemonEnabled).toHaveBeenCalledWith(false))
    expect(await screen.findByText(/Rubicon is not running/)).toBeTruthy()
  })
})
