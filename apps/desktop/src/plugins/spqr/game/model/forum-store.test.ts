// @vitest-environment jsdom

import { afterEach, expect, test, vi } from 'vitest'

import { FORUM_WORLD } from './forum'
import { canSealForumRoom } from '../doors'
import { forumDestinationPoint } from '../navigation'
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

test('adds editable topology, derives doorway seams, and persists room changes through history', () => {
  const station = $forumStation.get()
  const spawn = station.rooms[station.meta.spawnRoomId ?? '']!
  const id = `r${station._nid}`
  const candidates = station.order.flatMap(roomId => station.rooms[roomId]!.rects.flatMap(anchor => {
    const width = 4
    const height = 4
    const x = Math.floor((anchor.x1 + anchor.x2 - width + 1) / 2)
    const y = Math.floor((anchor.y1 + anchor.y2 - height + 1) / 2)
    return [
      { x1: anchor.x2 + 1, x2: anchor.x2 + width, y1: y, y2: y + height - 1 },
      { x1: anchor.x1 - width, x2: anchor.x1 - 1, y1: y, y2: y + height - 1 },
      { y1: anchor.y2 + 1, y2: anchor.y2 + height, x1: x, x2: x + width - 1 },
      { y1: anchor.y1 - height, y2: anchor.y1 - 1, x1: x, x2: x + width - 1 }
    ]
  }))
  let addedRect: typeof candidates[number] | undefined

  for (const rect of candidates) {
    const result = editForumStation(current => ({
      ...current, _nid: current._nid + 1,
      rooms: { ...current.rooms, [id]: { ...structuredClone(spawn), id, name: 'Added room', rects: [rect] } },
      order: [...current.order, id]
    }))
    if (result.ok) {addedRect = rect; break}
  }

  expect(addedRect).toBeTruthy()
  const world = $forumWorld.get()
  expect(world.zoneIdByDesignId[id]).toBe(id)
  const destination = forumDestinationPoint(id)
  expect(destination).toBeTruthy()
  expect(canSealForumRoom(id)).toBe(true)
  expect(world.projection.findPath(world.spawn, destination!)).not.toBeNull()
  expect(world.projection.doorSeams.filter(([a, b]) => world.projection.zoneAt(a) === id || world.projection.zoneAt(b) === id).length).toBeGreaterThanOrEqual(4)

  const rename = editForumStation(current => ({ ...current, rooms: { ...current.rooms, [id]: { ...current.rooms[id]!, name: 'Renamed room' } } }))
  expect(rename).toEqual({ ok: true })
  expect(undoForumStationEdit()).toBe(true)
  expect(redoForumStationEdit()).toBe(true)
  expect($forumStation.get().rooms[id]?.name).toBe('Renamed room')

  const remove = editForumStation(current => {
    const rooms = { ...current.rooms }
    delete rooms[id]
    return { ...current, rooms, order: current.order.filter(roomId => roomId !== id) }
  })
  expect(remove.ok).toBe(true)
  expect($forumWorld.get().zoneIdByDesignId[id]).toBeUndefined()
  expect(undoForumStationEdit()).toBe(true)
  expect($forumWorld.get().zoneIdByDesignId[id]).toBe(id)
})

test('rejects disconnected layouts, prop overlap, and an obstructed spawn', () => {
  const initial = $forumStation.get()
  const roomId = initial.meta.spawnRoomId!
  const room = initial.rooms[roomId]!
  const solidProp = initial.props.find(prop => prop.blocksMovement)!
  const disconnected = editForumStation(station => ({ ...station, rooms: { ...station.rooms, [roomId]: { ...room, rects: room.rects.map(rect => ({ ...rect, x1: rect.x1 + 30, x2: rect.x2 + 30 })) } } }))
  expect(disconnected.ok).toBe(false)
  const propsOverlap = editForumStation(station => ({ ...station, props: [...station.props, { id: 'overlap-test', type: 'fixture', x: solidProp.x, y: solidProp.y, width: 1, height: 1, blocksMovement: true }] }))
  expect(propsOverlap.ok).toBe(false)
  const obstructedSpawn = editForumStation(station => ({ ...station, props: [...station.props, { id: 'spawn-block-test', type: 'fixture', x: Math.floor((room.rects[0]!.x1 + room.rects[0]!.x2) / 2), y: Math.floor((room.rects[0]!.y1 + room.rects[0]!.y2) / 2), width: 1, height: 1, blocksMovement: true }] }))
  expect(obstructedSpawn.ok).toBe(false)
  expect($forumStation.get()).toEqual(initial)
})

test('rejects corridors below the Forum minimum clear width', () => {
  const station = $forumStation.get()
  const spawn = station.rooms[station.meta.spawnRoomId ?? '']!
  const id = `r${station._nid}`
  const rect = { x1: spawn.rects[0]!.x2 + 1, x2: spawn.rects[0]!.x2 + 3, y1: spawn.rects[0]!.y1, y2: spawn.rects[0]!.y1 + 3 }
  const result = editForumStation(current => ({
    ...current,
    rooms: { ...current.rooms, [id]: { ...structuredClone(spawn), id, kind: 'corridor', name: 'Too narrow', rects: [rect] } },
    order: [...current.order, id]
  }))

  expect(result.ok).toBe(false)
  expect($forumStation.get()).toEqual(station)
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
