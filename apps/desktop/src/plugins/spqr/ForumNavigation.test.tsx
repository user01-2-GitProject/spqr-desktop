// @vitest-environment jsdom

import { host } from '@hermes/plugin-sdk'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { CommandPane } from './CommandPane'
import { $forumSealedRooms } from './game/doors'
import { ForumLevelView } from './game/ForumLevelView'
import { $forumStation, editForumStation, resetForumStation } from './game/model/forum-store'
import { $forumCurrentRoom, $forumGameState, $forumNavigationRequest, $forumSelectedDestination, $forumTaskRoom, forumDestinationPoint, resetForumGame, routeForumTo } from './game/navigation'
import { HomeView } from './HomeView'

afterEach(() => {
  cleanup()
  resetForumGame()
  $forumSealedRooms.set([])
  $forumNavigationRequest.set(null)
  resetForumStation()
  window.localStorage.clear()
  vi.useRealTimers()
})

test('choosing a Forum room in the game menu routes Hermes in the main viewer', async () => {
  render(<CommandPane />)
  render(<ForumLevelView />)

  fireEvent.click(screen.getByRole('button', { name: 'Basilica' }))

  await waitFor(() => expect(screen.getByText('LOCAL PREVIEW · Basilica')).toBeTruthy(), { timeout: 14_000 })
  expect($forumCurrentRoom.get()).toBe('basilica')
  expect($forumNavigationRequest.get()).toBeNull()
})

test('the room menu seals non-trunk rooms and keeps the atrium open', () => {
  render(<CommandPane />)

  fireEvent.click(screen.getByRole('button', { name: 'Seal Basilica' }))

  expect($forumSealedRooms.get()).toContain('basilica')
  expect(screen.getByRole('button', { name: 'Unseal Basilica' }).getAttribute('aria-pressed')).toBe('true')
  expect((screen.getByRole('button', { name: "Trunk Emperor's Court" }) as HTMLButtonElement).disabled).toBe(true)
})

test('newly added rooms appear in the menu, route through their derived seam, and can be sealed', async () => {
  render(<CommandPane />)
  render(<ForumLevelView />)
  fireEvent.click(screen.getByText('Edit Forum layout'))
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
  fireEvent.click(screen.getByText('Edit Forum layout'))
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
  render(<CommandPane />)

  expect((screen.getByRole('button', { name: 'Occupied Basilica' }) as HTMLButtonElement).disabled).toBe(true)
})

test('navigation reports when a sealed room has no open route', () => {
  $forumSealedRooms.set(['basilica'])
  render(<CommandPane />)
  render(<ForumLevelView />)

  fireEvent.click(screen.getByRole('button', { name: 'Basilica' }))

  expect(screen.getByText(/No open route to that location/)).toBeTruthy()
})

test('the game Party labels its shortcut to Noodles conversations clearly', () => {
  const revealPane = vi.spyOn(host, 'revealPane')
  render(<CommandPane />)

  fireEvent.click(screen.getByRole('button', { name: 'Noodles conversations' }))

  expect(revealPane).toHaveBeenCalledWith('hermes-bots:pane')
})

test('the second-viewer selector opens a live Forum overview', () => {
  render(<HomeView />)

  fireEvent.change(screen.getByRole('combobox', { name: 'Second viewer' }), { target: { value: 'forum-overview' } })

  expect(screen.getByRole('complementary', { name: 'Forum overview second viewer' })).toBeTruthy()
  expect(screen.getByRole('img', { name: 'Live Forum overview with rooms, current route, and active unit location' })).toBeTruthy()
})

test('an in-progress route survives unmounting and resumes when Home returns', () => {
  vi.useFakeTimers()
  render(<CommandPane />)
  const firstMount = render(<ForumLevelView />)

  fireEvent.click(screen.getByRole('button', { name: 'Basilica' }))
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
