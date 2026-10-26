// @vitest-environment jsdom

import { afterEach, expect, test, vi } from 'vitest'

import { FORUM_WORLD } from './forum'
import {
  $forumStation,
  $forumStationHistory,
  $forumWorld,
  editForumStation,
  redoForumStationEdit,
  resetForumStation,
  undoForumStationEdit
} from './forum-store'

afterEach(() => {
  resetForumStation()
  window.localStorage.clear()
})

test('persists the canonical station and keeps prop edits undoable and redoable', () => {
  const initial = $forumStation.get()
  const prop = initial.props.find(item => item.id === 'west-fountain')

  expect(prop).toBeTruthy()

  if (!prop) {return}
  const result = editForumStation(station => ({
    ...station,
    props: station.props.map(item => item.id === prop.id ? { ...item, x: item.x + 1 } : item)
  }))

  expect(result).toEqual({ ok: true })
  expect($forumStation.get().props.find(item => item.id === prop.id)?.x).toBe(prop.x + 1)
  expect($forumWorld.get().projection.props.find(item => item.id === prop.id)?.x).toBe(prop.x + 1 - $forumWorld.get().projection.origin.x)

  const saved = JSON.parse(window.localStorage.getItem('spqr.station.forum') ?? 'null')

  expect(saved).toMatchObject({ schema: 'spqr.forum.station', version: 1 })
  expect(saved.past).toHaveLength(1)
  expect(undoForumStationEdit()).toBe(true)
  expect($forumStation.get()).toEqual(initial)
  expect(redoForumStationEdit()).toBe(true)
  expect($forumStation.get().props.find(item => item.id === prop.id)?.x).toBe(prop.x + 1)
})

test('rejects invalid station edits without adding history or replacing the saved map', () => {
  const initial = $forumStation.get()
  const result = editForumStation(station => ({
    ...station,
    props: station.props.map(prop => prop.id === 'west-fountain' ? { ...prop, x: 300 } : prop)
  }))

  expect(result.ok).toBe(false)
  expect($forumStation.get()).toEqual(initial)
  expect($forumStationHistory.get().past).toHaveLength(0)
})

test('migrates a pre-envelope station save and retains its geometry', async () => {
  const legacyStation = structuredClone(FORUM_WORLD.station)
  const movedProp = legacyStation.props.find(prop => prop.id === 'west-fountain')

  expect(movedProp).toBeTruthy()

  if (!movedProp) {return}
  movedProp.x += 1
  window.localStorage.setItem('spqr.station.forum', JSON.stringify(legacyStation))
  vi.resetModules()

  const restored = await import('./forum-store')
  const saved = JSON.parse(window.localStorage.getItem('spqr.station.forum') ?? 'null')

  expect(restored.$forumStation.get().props.find(prop => prop.id === movedProp.id)?.x).toBe(movedProp.x)
  expect(saved).toMatchObject({ schema: 'spqr.forum.station', version: 1 })
  expect(saved.past).toEqual([])
  expect(saved.future).toEqual([])
})
