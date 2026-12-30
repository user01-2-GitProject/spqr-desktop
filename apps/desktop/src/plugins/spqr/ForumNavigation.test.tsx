// @vitest-environment jsdom

import type * as PluginSdk from '@hermes/plugin-sdk'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { ForumMenu, PartyPane } from './CommandPane'
import { $forumSealedRooms } from './game/doors'
import { $forumEntities, resetForumEntities, syncForumAgentRoster } from './game/entities'
import { ForumLevelView } from './game/ForumLevelView'
import { $forumStation, editForumStation, resetForumStation } from './game/model/forum-store'
import { $forumCurrentRoom, $forumGameState, $forumNavigationRequest, $forumSelectedDestination, $forumTaskRoom, forumDestinationPoint, resetForumGame, routeForumTo } from './game/navigation'
import { HomeView } from './HomeView'

const partyMocks = vi.hoisted(() => ({ revealPane: vi.fn(), openSpqrWindow: vi.fn() }))

vi.mock('@hermes/plugin-sdk', async importOriginal => {
  const original = await importOriginal<typeof PluginSdk>()
  return { ...original, host: { ...original.host, revealPane: partyMocks.revealPane } }
})
vi.mock('@/components/pane-shell/tree/spqr-floating-state', () => ({ openSpqrWindow: partyMocks.openSpqrWindow }))

afterEach(() => {
  cleanup()
  resetForumGame()
  resetForumEntities()
  $forumSealedRooms.set([])
  $forumNavigationRequest.set(null)
  resetForumStation()
  window.localStorage.clear()
  partyMocks.revealPane.mockClear()
  partyMocks.openSpqrWindow.mockClear()
  vi.useRealTimers()
})

test('choosing a Colosseum room in the game menu routes Hermes in the main viewer', async () => {
  render(<ForumMenu />)
  render(<ForumLevelView />)

  fireEvent.click(screen.getByRole('button', { name: 'Pulvinar' }))

  await waitFor(() => expect(screen.getByText('LOCAL PREVIEW · Pulvinar')).toBeTruthy(), { timeout: 14_000 })
  expect($forumCurrentRoom.get()).toBe('basilica')
  expect($forumNavigationRequest.get()).toBeNull()
})

test('the room menu seals non-trunk rooms and keeps the Harena (atrium) open', () => {
  render(<ForumMenu />)

  fireEvent.click(screen.getByRole('button', { name: 'Seal Pulvinar' }))

  expect($forumSealedRooms.get()).toContain('basilica')
  expect(screen.getByRole('button', { name: 'Unseal Pulvinar' }).getAttribute('aria-pressed')).toBe('true')
  expect((screen.getByRole('button', { name: 'Trunk Harena' }) as HTMLButtonElement).disabled).toBe(true)
})

test('newly added rooms appear in the menu, route through their derived seam, and can be sealed', async () => {
  render(<ForumMenu />)
  render(<ForumLevelView />)
  fireEvent.click(screen.getByText('Edit Colosseum layout'))
  fireEvent.click(screen.getByRole('button', { name: 'Add room' }))
  const roomId = $forumStation.get().order.at(-1)
  const roomName = roomId ? $forumStation.get().rooms[roomId]?.name : null
  expect(roomId).toBeTruthy()
  expect(roomName).toBeTruthy()
  if (!roomId || !roomName) {return}
  const destinationButton = await screen.findByRole('button', { name: roomName })
  fireEvent.click(destinationButton)
  await waitFor(() => expect($forumNavigationRequest.get()).toBeNull())
  expect($forumSealedRooms.get()).not.toContain(roomId)
  fireEvent.click(screen.getByRole('button', { name: `Seal ${roomName}` }))
  expect($forumSealedRooms.get()).toContain(roomId)
})

test('removing a routed room clears stale travel and task context', () => {
  render(<ForumLevelView />)
  fireEvent.click(screen.getByText('Edit Colosseum layout'))
  fireEvent.click(screen.getByRole('button', { name: 'Add room' }))
  const roomId = $forumStation.get().order.at(-1)
  const destination = roomId ? forumDestinationPoint(roomId) : null
  expect(destination).toBeTruthy()
  if (!roomId || !destination) {return}

  expect(routeForumTo(destination, roomId)).toBe(true)
  $forumTaskRoom.set(roomId)
  expect($forumSelectedDestination.get()).toBe(roomId)
  const result = editForumStation(station => {
    const rooms = { ...station.rooms }
    delete rooms[roomId]
    return { ...station, rooms, order: station.order.filter(id => id !== roomId) }
  })

  expect(result.ok).toBe(true)
  expect($forumGameState.get()).toMatchObject({ route: [], destination: null })
  expect($forumSelectedDestination.get()).toBeNull()
  expect($forumTaskRoom.get()).toBe('atrium')
})

test('the room menu keeps a room open while the local unit is inside it', () => {
  const basilica = forumDestinationPoint('basilica')

  expect(basilica).toBeTruthy()

  if (!basilica) {return}
  $forumGameState.set({ position: basilica, route: [], destination: null })
  render(<ForumMenu />)

  expect((screen.getByRole('button', { name: 'Occupied Pulvinar' }) as HTMLButtonElement).disabled).toBe(true)
})

test('navigation reports when a sealed room has no open route', () => {
  $forumSealedRooms.set(['basilica'])
  render(<ForumMenu />)
  render(<ForumLevelView />)

  fireEvent.click(screen.getByRole('button', { name: 'Pulvinar' }))

  expect(screen.getByText(/No open route to that location/)).toBeTruthy()
})

test('the game Party does not open a Hermes-owned conversations pane', () => {
  render(<PartyPane />)

  expect(screen.queryByRole('button', { name: 'Noodles conversations' })).toBeNull()
})

test('the Party holds the recruits and creates one without leaving', () => {
  window.localStorage.setItem('spqr-bridge:bots:v1', JSON.stringify([{ id: 'b', name: 'Scribe', agentId: 'puq', slot: 'caesar', notes: '', defaultAccess: 'read_only' }]))
  render(<PartyPane />)

  const recruits = screen.getByRole('region', { name: 'Recruits' })
  expect(recruits.textContent).toContain('Scribe')
  recruits.scrollIntoView = vi.fn()
  recruits.querySelector('details')!.open = false
  fireEvent.click(screen.getByRole('button', { name: 'Recruits' }))
  expect(recruits.scrollIntoView).toHaveBeenCalled()
  expect(recruits.querySelector('details')!.open).toBe(true)

  fireEvent.click(screen.getByRole('button', { name: 'Create recruit' }))
  expect(screen.getByLabelText('Recruit name')).toBeTruthy()
  expect(partyMocks.revealPane).not.toHaveBeenCalled()
})

test('the Party shows each enabled SPQR agent exactly once', () => {
  const ids = ['claude', 'codex', 'gemini', 'iggy', 'omp']
  syncForumAgentRoster(ids.map(agentId => ({ slot: 'spqr-desktop', agentId })))
  render(<PartyPane />)

  expect(document.querySelectorAll('.spqr-hermes-agent')).toHaveLength(5)
  ids.forEach(id => expect(screen.getByRole('button', { name: new RegExp(`^${id}`) })).toBeTruthy())
})

test('the Party lists the agents of Rubicon with their switches', async () => {
  const before = window.spqrDesktop
  window.spqrDesktop = { agentSwitches: { list: async () => ({ agents: [{ id: 'opencode', state: 'off', usageKnown: true, programMissing: false, unconfined: false }] }), set: vi.fn() } } as unknown as typeof before

  try {
    render(<PartyPane />)
    expect((await screen.findByRole('switch', { name: 'opencode' })).getAttribute('aria-checked')).toBe('false')

    const list = screen.getByRole('region', { name: 'Agents on Rubicon' })
    list.scrollIntoView = vi.fn()
    fireEvent.click(screen.getByRole('button', { name: 'Agents on or off' }))
    expect(list.scrollIntoView).toHaveBeenCalled()
  } finally {
    window.spqrDesktop = before
  }
})

test('opening a second view of the Colosseum leaves a unit where the user put it', () => {
  syncForumAgentRoster([{ slot: 'spqr-desktop', agentId: 'codex' }])
  render(<ForumLevelView />)
  const basilica = forumDestinationPoint('basilica')!
  act(() => $forumEntities.set($forumEntities.get().map(entity => ({ ...entity, position: basilica, route: [], destination: null }))))
  expect($forumEntities.get()[0]!.route).toEqual([])

  render(<HomeView />)

  expect($forumEntities.get()[0]!.route).toEqual([])
})

test('the second-viewer selector opens a live Colosseum overview', () => {
  render(<HomeView />)

  fireEvent.change(screen.getByRole('combobox', { name: 'Second viewer' }), { target: { value: 'forum-overview' } })

  expect(screen.getByRole('complementary', { name: 'Colosseum overview second viewer' })).toBeTruthy()
  expect(screen.getByRole('img', { name: 'Live Colosseum overview with rooms, current route, and active unit location' })).toBeTruthy()
})

test('an in-progress route survives unmounting and resumes when Home returns', () => {
  vi.useFakeTimers()
  render(<ForumMenu />)
  const firstMount = render(<ForumLevelView />)

  fireEvent.click(screen.getByRole('button', { name: 'Pulvinar' }))
  expect($forumGameState.get().route.length).toBeGreaterThan(0)

  act(() => vi.advanceTimersByTime(110))
  const remainingRoute = $forumGameState.get().route.length
  firstMount.unmount()
  expect($forumGameState.get().route.length).toBe(remainingRoute)

  render(<ForumLevelView />)
  act(() => vi.advanceTimersByTime(110))

  expect($forumGameState.get().route.length).toBe(remainingRoute - 1)
})

test('an invalid room request does not cancel a valid route already underway', () => {
  const destination = forumDestinationPoint('basilica')

  expect(destination).not.toBeNull()

  if (!destination) {return}

  expect(routeForumTo(destination, 'basilica')).toBe(true)
  const route = $forumGameState.get().route
  $forumNavigationRequest.set({ destinationId: 'missing-room' })

  render(<ForumLevelView />)

  expect($forumGameState.get().route).toEqual(route)
  expect($forumNavigationRequest.get()).toBeNull()
})

test('the unit position and in-progress route restore from local game storage', async () => {
  const { $forumGameState, forumDestinationPoint, routeForumTo } = await import('./game/navigation')
  const destination = forumDestinationPoint('basilica')

  expect(destination).not.toBeNull()

  if (!destination) {return}

  expect(routeForumTo(destination, 'basilica')).toBe(true)
  const saved = $forumGameState.get()
  expect(window.localStorage.getItem('spqr.game.forum-v2')).not.toBeNull()

  vi.resetModules()

  const restored = await import('./game/navigation')

  expect(restored.$forumGameState.get()).toEqual(saved)
})
