// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { buildEmperorTaskPrompt } from '../bridge/emperor-prompt'
import { loadEmperor, saveEmperor } from '../bridge/emperors'
import { SPQR_SLOT_KEY } from '../bridge/roster'
import { assignWorkflowOccupant, createWorkflowLayout } from '../workflow/layout'
import { $workflowLayout } from '../workflow/store'

import { $forumActiveEntityId, $forumEntities, forumEntityDestination, forumRoomIdAt, moveForumEntity, resetForumEntities, routeForumEntityTo, syncForumAgentRoster } from './entities'
import { ForumLevelView } from './ForumLevelView'
import { FORUM_LOCATION_NAMES, FORUM_WORLD } from './model/forum'
import { $forumStation, $forumWorld, resetForumStation } from './model/forum-store'
import { $forumNavigationRequest, $forumSelectedDestination, $forumTaskRoom, resetForumGame } from './navigation'
import { $forumRoomTeams, resetForumRoomTeams, setForumRoomTeamMember } from './room-policy'
import { RoomTaskPanel } from './RoomTaskPanel'

type BridgeApi = NonNullable<Window['spqrDesktop']>['bridge']
type StartInput = Parameters<BridgeApi['start']>[0]
type TaskView = Awaited<ReturnType<BridgeApi['get']>>

afterEach(() => {
  cleanup()
  resetForumGame()
  resetForumEntities()
  resetForumRoomTeams()
  resetForumStation()
  localStorage.removeItem('spqr-bridge:emperor:v1')
  vi.restoreAllMocks()
})

function fakeApi(overrides: Partial<BridgeApi> = {}): BridgeApi {
  const teams = structuredClone($forumRoomTeams.get())
  const start = vi.fn(async (input: StartInput) => ({ task_id: 'task-1', agent_id: input.agent_id, state: 'completed', terminal: true, result_text: 'Room reviewed.' }))

  return {
    status: vi.fn(async () => ({ configDir: '/config', repo: '/spqr', daemonRunning: true, scriptFound: true, slots: ['caesar'], defaultWorkspace: '/spqr/workspaces' })),
    setDaemonEnabled: vi.fn(),
    agents: vi.fn(async () => ({ agents: [{ id: 'codex', adapter: 'codex', enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] }], max_timeout_seconds: 60 })),
    forumRoomTeams: vi.fn(async () => structuredClone(teams)),
    setForumRoomTeamMember: vi.fn(async (roomId, member, allowed) => {
      const current = teams[roomId] ?? []
      const next = allowed
        ? [...current.filter(item => item.slot !== member.slot || item.agentId !== member.agentId), member]
        : current.filter(item => item.slot !== member.slot || item.agentId !== member.agentId)
      if (next.length) {teams[roomId] = next} else {delete teams[roomId]}
      return structuredClone(teams)
    }),
    start,
    get: vi.fn(),
    cancel: vi.fn(),
    jobs: vi.fn(async () => []),
    writeForumTopic: vi.fn(async () => ({ path: '/w/forum/t.md' })),
    ...overrides,
    startForumTask: overrides.startForumTask ?? vi.fn(async input => (overrides.start ?? start)(input))
  }
}

test('Home dispatches only after explicit submit and keeps room tasks read-only', async () => {
  saveEmperor('nero')
  setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'codex' }, true)
  $forumSelectedDestination.set('basilica')
  const api = fakeApi()
  render(<RoomTaskPanel api={api} />)

  await waitFor(() => expect(screen.getByRole('option', { name: 'codex' })).toBeTruthy())
  expect(api.start).not.toHaveBeenCalled()

  const workspace = screen.getByRole('textbox', { name: 'Workspace directory' }) as HTMLInputElement
  expect(workspace.value).toBe('/spqr/workspaces')
  fireEvent.change(workspace, { target: { value: '/spqr/workspaces/forum-task-01' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Task for this room' }), { target: { value: 'Inspect the room wiring.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send read-only task' }))

  await waitFor(() => expect(api.startForumTask).toHaveBeenCalledWith({
    room_id: 'atrium',
    slot: 'caesar',
    agent_id: 'codex',
    task: 'Inspect the room wiring.',
    workspace: '/spqr/workspaces/forum-task-01',
    // codex is not the Imperator here, so the emperor's voice is not attached.
    context: 'SPQR game unit: caesar/codex; location: Harena',
    access: 'read_only'
  }))
  expect(screen.getByLabelText('Agent result').textContent).toBe('Room reviewed.')
})

test('the unit holding the Imperator seat gets the task persona, closed by the task-first rule', async () => {
  saveEmperor('augustus')
  const before = $workflowLayout.get()
  $workflowLayout.set(assignWorkflowOccupant(createWorkflowLayout(4), 'delegator', { slot: 'caesar', agentId: 'codex' }))
  setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'codex' }, true)
  const api = fakeApi()
  render(<RoomTaskPanel api={api} />)

  await waitFor(() => expect(screen.getByRole('option', { name: 'codex' })).toBeTruthy())
  fireEvent.change(screen.getByRole('textbox', { name: 'Task for this room' }), { target: { value: 'List the files.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send read-only task' }))

  try {
    await waitFor(() => expect(api.startForumTask).toHaveBeenCalledWith(expect.objectContaining({
      context: `SPQR game unit: caesar/codex; location: Harena\n\n${buildEmperorTaskPrompt(loadEmperor())}`
    })))
    const context = vi.mocked(api.startForumTask).mock.calls[0]![0].context ?? ''
    expect(context).not.toContain('Whenever you give the user a choice')
  } finally {
    $workflowLayout.set(before)
  }
})

test('a running room task can be cancelled and its terminal status is retained', async () => {
  setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'codex' }, true)
  let resolvePoll: (value: TaskView) => void = () => {}
  const api = fakeApi({
    start: vi.fn(async input => ({ task_id: 'task-running', agent_id: input.agent_id, state: 'running', terminal: false })),
    get: vi.fn(() => new Promise<TaskView>(resolve => { resolvePoll = resolve })),
    cancel: vi.fn(async () => ({ task_id: 'task-running', agent_id: 'codex', state: 'cancelled', terminal: true }))
  })
  render(<RoomTaskPanel api={api} />)

  await waitFor(() => expect(screen.getByRole('option', { name: 'codex' })).toBeTruthy())
  fireEvent.change(screen.getByRole('textbox', { name: 'Task for this room' }), { target: { value: 'Inspect a slow route.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send read-only task' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel task' }))

  await waitFor(() => expect(api.cancel).toHaveBeenCalledWith({ slot: 'caesar', task_id: 'task-running' }))
  await waitFor(() => expect(screen.getByText('cancelled', { selector: '.spqr-room-task-state' })).toBeTruthy())
  expect(screen.queryByRole('button', { name: 'Cancel task' })).toBeNull()
  resolvePoll({ task_id: 'task-running', agent_id: 'codex', state: 'running', terminal: false })
  await waitFor(() => expect(screen.getByText('cancelled', { selector: '.spqr-room-task-state' })).toBeTruthy())
})

test('a room selected in navigation becomes the task dock context', async () => {
  const api = fakeApi({
    status: vi.fn(async () => ({ configDir: '/config', repo: '/spqr', daemonRunning: true, scriptFound: true, slots: [] }))
  })
  render(<ForumLevelView />)
  render(<RoomTaskPanel api={api} />)

  $forumNavigationRequest.set({ destinationId: 'basilica' })

  const taskDock = screen.getByRole('region', { name: 'Room task dock' })

  expect(await within(taskDock).findByText('Pulvinar')).toBeTruthy()
})

test('the task dock stays disabled when the bridge is offline', async () => {
  const api = fakeApi({ status: vi.fn(async () => ({ configDir: '/config', repo: '/spqr', daemonRunning: false, scriptFound: true, slots: ['caesar'] })) })
  render(<RoomTaskPanel api={api} />)

  await waitFor(() => expect(screen.getByText('Rubicon offline')).toBeTruthy())
  expect((screen.getByRole('button', { name: 'Send read-only task' }) as HTMLButtonElement).disabled).toBe(true)
})

test('loads each Colosseum unit once through the selected SPQR slot', async () => {
  localStorage.setItem(SPQR_SLOT_KEY, 'spqr-desktop')
  const ids = ['claude', 'codex', 'gemini', 'iggy', 'omp']
  const api = fakeApi({
    status: vi.fn(async () => ({ configDir: '/config', repo: '/spqr', daemonRunning: true, scriptFound: true, slots: ['spqr-desktop', 'caesar', 'omp'], defaultWorkspace: '/spqr/workspaces' })),
    agents: vi.fn(async () => ({ agents: ids.map(id => ({ id, adapter: id, enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] })), max_timeout_seconds: 60 }))
  })
  render(<RoomTaskPanel api={api} />)

  await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(5))
  expect(screen.getByRole('checkbox', { name: 'Add to Harena team: spqr-desktop · codex' })).toBeTruthy()
  expect(api.agents).toHaveBeenCalledTimes(1)
  expect(api.agents).toHaveBeenCalledWith('spqr-desktop')
  expect(api.jobs).toHaveBeenCalled()
})

test('a failed start leaves the other agents in the selected roster available', async () => {
  setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'codex' }, true)
  setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'omp-fast' }, true)
  const api = fakeApi({
    status: vi.fn(async () => ({ configDir: '/config', repo: '/spqr', daemonRunning: true, scriptFound: true, slots: ['caesar', 'omp'], defaultWorkspace: '/spqr/workspaces' })),
    agents: vi.fn(async () => ({
      agents: ['codex', 'omp-fast'].map(id => ({ id, adapter: id, enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] })),
      max_timeout_seconds: 60
    })),
    startForumTask: vi.fn(async () => { throw new Error('selected provider unavailable') })
  })
  render(<RoomTaskPanel api={api} />)

  const healthyUnit = await screen.findByRole('checkbox', { name: 'Remove from Harena team: caesar · codex' }) as HTMLInputElement
  await screen.findByRole('checkbox', { name: 'Remove from Harena team: caesar · omp-fast' })
  await waitFor(() => expect(screen.getByRole('option', { name: 'omp-fast' })).toBeTruthy())
  fireEvent.change(screen.getByRole('combobox', { name: 'Agent' }), { target: { value: 'omp-fast' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Task for this room' }), { target: { value: 'Check the selected provider.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send read-only task' }))

  expect((await screen.findByRole('alert')).textContent).toContain('selected provider unavailable')
  expect(healthyUnit.checked).toBe(true)
  expect(screen.getByRole('checkbox', { name: 'Remove from Harena team: caesar · omp-fast' })).toBeTruthy()
})

test('room tasks are denied until the selected identity is explicitly added to the room team', async () => {
  const api = fakeApi()
  render(<RoomTaskPanel api={api} />)

  await waitFor(() => expect(screen.getByText('No room team members in this slot')).toBeTruthy())
  const submit = screen.getByRole('button', { name: 'Send read-only task' }) as HTMLButtonElement
  fireEvent.change(screen.getByRole('textbox', { name: 'Workspace directory' }), { target: { value: '/spqr/workspaces/room-policy' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Task for this room' }), { target: { value: 'Review the room team policy.' } })
  expect(submit.disabled).toBe(true)
  expect(api.start).not.toHaveBeenCalled()

  fireEvent.click(await screen.findByRole('checkbox', { name: 'Add to Harena team: caesar · codex' }))
  await waitFor(() => expect(screen.getByRole('option', { name: 'codex' })).toBeTruthy())
  await waitFor(() => expect(submit.disabled).toBe(false))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Remove from Harena team: caesar · codex' }))
  await waitFor(() => expect(submit.disabled).toBe(true))
  expect(api.start).not.toHaveBeenCalled()
})

test('the task dock follows the selected unit after its route is interrupted', async () => {
  syncForumAgentRoster([{ slot: 'caesar', agentId: 'codex' }])
  const entity = $forumEntities.get()[0]
  const target = forumEntityDestination('basilica')

  expect(entity).toBeTruthy()
  expect(target).not.toBeNull()

  if (!entity || !target) {return}
  $forumActiveEntityId.set(entity.id)
  $forumTaskRoom.set('basilica')
  expect(routeForumEntityTo(entity.id, target)).toBe(true)
  const local = FORUM_WORLD.projection.worldToLocal(entity.position)
  const step = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }].find(candidate =>
    FORUM_WORLD.projection.canStep(local, { x: local.x + candidate.x, y: local.y + candidate.y })
      && forumRoomIdAt(FORUM_WORLD.projection.localToWorld({ x: local.x + candidate.x, y: local.y + candidate.y })) !== 'basilica'
  )

  expect(step).toBeTruthy()

  if (!step) {return}
  expect(moveForumEntity(entity.id, step)).toBe(true)
  const moved = $forumEntities.get().find(item => item.id === entity.id)
  const roomId = moved ? forumRoomIdAt(moved.position) : null

  expect(moved?.destination).toBeNull()
  expect(roomId).toBeTruthy()

  if (!roomId) {return}

  render(<RoomTaskPanel api={fakeApi()} />)

  expect(screen.getByText(FORUM_LOCATION_NAMES[roomId])).toBeTruthy()
})

test('room task dock does not duplicate the Noodles conversations entry in the game menu', async () => {
  setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'codex' }, true)
  render(<RoomTaskPanel api={fakeApi()} />)

  await screen.findByRole('option', { name: 'codex' })
  expect(screen.queryByRole('button', { name: 'Noodles conversations' })).toBeNull()
})

test('the layout editor saves a prop move and exposes undo', () => {
  const before = $forumStation.get().props.find(prop => prop.id === 'west-fountain')

  expect(before).toBeTruthy()

  if (!before) {return}
  render(<ForumLevelView />)
  fireEvent.click(screen.getByText('Edit Colosseum layout'))
  fireEvent.change(screen.getByLabelText('Select Colosseum prop'), { target: { value: before.id } })
  fireEvent.click(screen.getByRole('button', { name: 'Move prop left' }))

  expect($forumStation.get().props.find(prop => prop.id === before.id)?.x).toBe(before.x - 1)
  expect($forumWorld.get().projection.props.find(prop => prop.id === before.id)?.x).toBe(before.x - 1 - $forumWorld.get().projection.origin.x)

  const undo = screen.getByRole('button', { name: 'Undo' })

  expect((undo as HTMLButtonElement).disabled).toBe(false)
  fireEvent.click(undo)
  expect($forumStation.get().props.find(prop => prop.id === before.id)?.x).toBe(before.x)
})

test('the layout editor adds, resizes, removes, and restores room topology', () => {
  render(<ForumLevelView />)
  fireEvent.click(screen.getByText('Edit Colosseum layout'))
  fireEvent.click(screen.getByRole('button', { name: 'Add room' }))
  const addedId = $forumStation.get().order.at(-1)
  expect(addedId).toBeTruthy()
  expect($forumWorld.get().station.rooms[addedId ?? '']?.kind).toBe('hab')
  fireEvent.change(screen.getByRole('textbox', { name: 'Footprint name' }), { target: { value: 'Records wing' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
  expect($forumStation.get().rooms[addedId ?? '']?.name).toBe('Records wing')
  expect($forumWorld.get().presentationByZone[addedId ?? '']?.name).toBe('Records wing')
  fireEvent.click(screen.getByRole('button', { name: 'Decrease footprint width' }))
  const resizedRect = $forumStation.get().rooms[addedId ?? '']?.rects[0]
  expect(resizedRect ? resizedRect.x2 - resizedRect.x1 + 1 : 0).toBe(4)
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
  fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
  fireEvent.click(screen.getByRole('button', { name: 'Remove footprint' }))
  expect($forumStation.get().rooms[addedId ?? '']).toBeUndefined()
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect($forumStation.get().rooms[addedId ?? '']).toBeTruthy()
})

test('the layout editor adds a corridor that preserves minimum clear width', () => {
  render(<ForumLevelView />)
  fireEvent.click(screen.getByText('Edit Colosseum layout'))
  fireEvent.click(screen.getByRole('button', { name: 'Add corridor' }))
  const id = $forumStation.get().order.at(-1)
  const rect = id ? $forumStation.get().rooms[id]?.rects[0] : undefined

  expect(id).toBeTruthy()
  expect(id ? $forumStation.get().rooms[id]?.kind : undefined).toBe('corridor')
  expect(rect ? Math.min(rect.x2 - rect.x1 + 1, rect.y2 - rect.y1 + 1) : 0).toBeGreaterThanOrEqual(4)
})

test('the layout editor creates, configures, removes, and restores props', () => {
  render(<ForumLevelView />)
  fireEvent.click(screen.getByText('Edit Colosseum layout'))
  fireEvent.click(screen.getByRole('button', { name: 'Add prop' }))

  const added = $forumStation.get().props.find(prop => prop.id === 'forum-prop-1')

  expect(added).toMatchObject({ type: 'forum-fixture', width: 1, height: 1, blocksMovement: false })
  fireEvent.click(screen.getByRole('button', { name: 'Increase prop width' }))
  fireEvent.click(screen.getByRole('button', { name: 'Blocks movement' }))
  expect(screen.getByText(/Layout saved|invalid/i).textContent).toBe('Layout saved.')
  expect($forumStation.get().props.find(prop => prop.id === added?.id)).toMatchObject({ width: 2, blocksMovement: true })

  fireEvent.click(screen.getByRole('button', { name: 'Remove prop' }))
  expect($forumStation.get().props.some(prop => prop.id === added?.id)).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect($forumStation.get().props.find(prop => prop.id === added?.id)).toMatchObject({ width: 2, blocksMovement: true })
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

test('the workflow stream says when a task was started outside SPQR Desktop', async () => {
  const api = fakeApi({
    jobs: vi.fn(async () => [{ slot: 'caesar', task_id: 'outside', agent_id: 'codex', task: '', workspace: '', access: 'unknown', created_at: 1, state: 'succeeded', terminal: true }])
  })
  render(<RoomTaskPanel api={api} />)

  expect(await within(screen.getByRole('region', { name: 'Workflow stream' })).findByText('Started outside SPQR Desktop · access unknown')).toBeTruthy()
})

test('Refresh notices that Rubicon came up after the task dock opened', async () => {
  const api = fakeApi()
  const running = await api.status()
  vi.mocked(api.status).mockResolvedValueOnce({ ...running, daemonRunning: false })
  render(<RoomTaskPanel api={api} />)
  expect(await screen.findByText('Rubicon offline')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))

  expect(await screen.findByText('Ready')).toBeTruthy()
})

test('a room team member that is off is named, with where to turn it on', async () => {
  setForumRoomTeamMember('atrium', { slot: 'caesar', agentId: 'codex' }, true)
  const api = fakeApi()
  const answer = await api.agents('caesar')
  vi.mocked(api.agents).mockResolvedValue({ ...answer, agents: answer.agents.map(agent => ({ ...agent, enabled: false, status: 'off' as const })) })
  render(<RoomTaskPanel api={api} />)

  expect((await screen.findByRole('note')).textContent).toBe('codex is off. Turn it on in Party.')
  expect(screen.queryByRole('option', { name: 'codex' })).toBeNull()
})
