import { useStore } from '@nanostores/react'
import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from 'react'

import { EMPEROR_EVENT, loadEmperor } from '../bridge/emperors'
import { useSpqrRoster } from '../bridge/roster'
import { spqrTaskKey, startedOutsideDesktop, useSpqrTasks } from '../bridge/tasks'
import type { BridgeApi } from '../bridge/types'
import { $everyoneChatTimestamps } from '../chat/everyone-metrics'
import type { MemoryApi } from '../memory/types'
import { $workflowLayout } from '../workflow/store'

import { type ActivityReading, fixtureRoleForRoom, readActivity } from './activity'
import { $forumSealedRooms } from './doors'
import { dutyKey, dutyPlan, isActiveTaskState } from './duty'
import { $forumActiveEntityId, $forumEntities, advanceForumEntity, forumEntityDestination, forumRoomIdAt, moveForumEntity, routeForumEntityTo, syncForumAgentRoster } from './entities'
import { ForumEntityOverlay } from './ForumEntityOverlay'
import { type ForumItemSignalSnapshot, readForumItemSignals } from './item-signals'
import { createForumWorld } from './model/forum'
import { $forumStationHistory, $forumUnplacedFixtures, $forumWorld, editForumStation, redoForumStationEdit, resetForumStation, undoForumStationEdit } from './model/forum-store'
import type { StationRoom, TilePoint } from './model/station'
import {
  $forumGameState,
  $forumNavigationMessage,
  $forumNavigationRequest,
  $forumTaskRoom,
  advanceForumRoute,
  forumDestinationPoint,
  moveForumOneTile,
  navigateToForumPoint,
  routeForumTo
} from './navigation'
import { buildForumIsoScene } from './render/forum-iso-scene'
import { ForumIsoStage } from './render/ForumIsoStage'
import { createIsoMetrics, isoPickTile } from './render/iso'

function pointKey(point: TilePoint) {
  return `${point.x},${point.y}`
}

function roomCenter(bounds: { x1: number; y1: number; x2: number; y2: number }): TilePoint {
  return { x: Math.floor((bounds.x1 + bounds.x2) / 2), y: Math.floor((bounds.y1 + bounds.y2) / 2) }
}

export function ForumLevelView() {
  const api = window.spqrDesktop?.bridge as BridgeApi | undefined
  const roster = useSpqrRoster(api)
  const tasks = useSpqrTasks(api, roster.slot)
  const memoryApi = window.spqrDesktop?.memory as MemoryApi | undefined
  const chatTimestamps = useStore($everyoneChatTimestamps)
  const [memoryNotes, setMemoryNotes] = useState<number | undefined>()
  const [councilMembers, setCouncilMembers] = useState<number | undefined>()
  const workflowLayout = useStore($workflowLayout)
  const [persona, setPersona] = useState(() => ({ emperor: loadEmperor() }))
  useEffect(() => {
    if (!roster.status) {return}
    syncForumAgentRoster(roster.agents.filter(agent => agent.enabled).map(agent => ({ slot: agent.slot, agentId: agent.id })))
  }, [roster.agents, roster.status])
  useEffect(() => {
    const refreshPersona = () => setPersona({ emperor: loadEmperor() })
    window.addEventListener(EMPEROR_EVENT, refreshPersona)
    window.addEventListener('storage', refreshPersona)
    return () => {
      window.removeEventListener(EMPEROR_EVENT, refreshPersona)
      window.removeEventListener('storage', refreshPersona)
    }
  }, [])
  useEffect(() => {
    if (!api) {return}
    let current = true
    void api.forumRoomTeams().then(teams => {
      if (current) {setCouncilMembers(teams.curia?.length ?? 0)}
    }).catch(() => {if (current) {setCouncilMembers(undefined)}})
    return () => {current = false}
  }, [api])
  const signalSnapshot = useMemo<ForumItemSignalSnapshot>(() => {
    const oldestRunning = tasks.jobs.filter(job => job.state === 'running' && !startedOutsideDesktop(job)).sort((a, b) => a.created_at - b.created_at)[0]

    return {
      status: roster.status,
      jobs: tasks.jobs,
      oldestRunning: oldestRunning ? tasks.details[spqrTaskKey(oldestRunning.slot, oldestRunning.task_id)] : undefined,
      maxTimeoutSeconds: oldestRunning ? roster.maxTimeoutSeconds : undefined,
      enabledAgents: roster.error ? undefined : roster.agents.filter(agent => agent.enabled).length,
      councilMembers,
      rostra: workflowLayout.positions.delegator?.occupant ? { emperorName: persona.emperor.name, brainSlot: workflowLayout.positions.delegator.occupant.slot } : null
    }
  }, [councilMembers, persona, roster.agents, roster.error, roster.maxTimeoutSeconds, roster.status, tasks.details, tasks.jobs, workflowLayout])
  useEffect(() => {
    if (!memoryApi) {return}
    let live = true
    const refresh = () => {void memoryApi.list().then(library => {if (live) {setMemoryNotes(library.notes.length)}}).catch(() => {if (live) {setMemoryNotes(undefined)}})}
    refresh()
    const timer = window.setInterval(refresh, 15000)
    return () => {live = false; window.clearInterval(timer)}
  }, [memoryApi])
  const itemReadings = useMemo(() => readForumItemSignals(signalSnapshot, memoryNotes, chatTimestamps), [signalSnapshot, memoryNotes, chatTimestamps])
  const forumWorld = useStore($forumWorld)
  const { projection, presentationByZone } = forumWorld
  const metrics = useMemo(() => createIsoMetrics({ tileSize: projection.tileSize }), [projection.tileSize])
  // Memoised deliberately: the route tick re-renders this component every
  // 110ms and the scene must not be rebuilt on each one.
  const scene = useMemo(
    () => buildForumIsoScene(projection, presentationByZone, metrics, itemReadings),
    [projection, presentationByZone, metrics, itemReadings]
  )
  const gameState = useStore($forumGameState)
  const navigationMessage = useStore($forumNavigationMessage)
  const navigationRequest = useStore($forumNavigationRequest)
  const sealedRooms = useStore($forumSealedRooms)
  const entities = useStore($forumEntities)
  const stationHistory = useStore($forumStationHistory)
  const unplacedFixtures = useStore($forumUnplacedFixtures)
  const availableEntities = useMemo(() => entities.filter(entity => entity.available), [entities])
  const activeEntityId = useStore($forumActiveEntityId)
  const activeEntity = availableEntities.find(entity => entity.id === activeEntityId)
  const [editorOpen, setEditorOpen] = useState(false)
  const [selectedPropId, setSelectedPropId] = useState<string | null>(null)
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null)
  const [roomNameDraft, setRoomNameDraft] = useState('')
  const [editMessage, setEditMessage] = useState<string | null>(null)
  const selectedProp = projection.props.find(prop => prop.id === selectedPropId)
  const selectedRoom = selectedRoomId ? forumWorld.station.rooms[selectedRoomId] : undefined

  useEffect(() => {setRoomNameDraft(selectedRoom?.name ?? '')}, [selectedRoomId, selectedRoom?.name])
  const localSpawn = projection.worldToLocal(forumWorld.spawn)
  const worldTargets = useMemo(() => Object.entries(forumWorld.zoneIdByDesignId)
    .map(([designId, zoneId]) => ({
      designId,
      zoneId,
      presentation: presentationByZone[zoneId],
      bounds: projection.zones[zoneId]
    }))
    .filter(item => item.presentation?.kind !== 'corridor' && item.bounds)
    .map(item => ({ ...item, center: projection.localToWorld(roomCenter(item.bounds)) })),
  [forumWorld, presentationByZone, projection])
  const activePosition = activeEntity?.position ?? gameState.position
  const localUnit = projection.worldToLocal(activePosition)
  const currentZone = projection.zoneAt(localUnit)

  useEffect(() => {
    if (!navigationRequest) {
      return
    }

    $forumNavigationRequest.set(null)

    const isRoomRequest = 'destinationId' in navigationRequest
    const destinationId = isRoomRequest ? navigationRequest.destinationId : null

    const requestedPoint = isRoomRequest
      ? forumDestinationPoint(navigationRequest.destinationId)
      : navigationRequest.point

    if (!requestedPoint) {
      return
    }

    const requestedZone = projection.zoneAt(projection.worldToLocal(requestedPoint))
    const roomId = destinationId ?? Object.entries(forumWorld.zoneIdByDesignId)
      .find(([, zoneId]) => zoneId === requestedZone)?.[0] ?? null

    if (activeEntity) {
      if (routeForumEntityTo(activeEntity.id, requestedPoint)) {
        $forumNavigationMessage.set(null)
        $forumTaskRoom.set(roomId)
      } else {
        $forumTaskRoom.set(forumRoomIdAt(activeEntity.position))
        $forumNavigationMessage.set('No open route to that location. Check whether its room is sealed.')
      }
    } else if (routeForumTo(requestedPoint, destinationId)) {
      $forumTaskRoom.set(roomId)
    }
  }, [activeEntity, navigationRequest, forumWorld, projection])

  // Watched, not played: when a unit's duty changes it walks to the room for
  // that kind of work, and back to the Ambulacra when it is free. Once per
  // change, so a unit moved by hand between duties stays where it was put.
  const dutyKeys = useRef<Record<string, string>>({})

  useEffect(() => {
    availableEntities.forEach((entity, index) => {
      const duty = { taskId: entity.taskId, taskState: entity.taskState, taskRoomId: entity.taskRoomId ?? null }
      const plan = dutyPlan({ ...duty, restIndex: index })
      const key = dutyKey(duty, plan)

      if (dutyKeys.current[entity.id] === key) {return}
      dutyKeys.current[entity.id] = key

      if (plan.kind === 'stay' || forumRoomIdAt(entity.position) === plan.roomId) {return}

      const point = forumEntityDestination(plan.roomId)

      if (point) {routeForumEntityTo(entity.id, point)}
    })
  }, [availableEntities])

  useEffect(() => {
    const hasRoutes = availableEntities.length ? availableEntities.some(entity => entity.route.length) : gameState.route.length > 0

    if (!hasRoutes) {
      return
    }

    const timer = window.setTimeout(() => {
      if (!availableEntities.length) {advanceForumRoute()}
      else {availableEntities.forEach(entity => advanceForumEntity(entity.id))}
    }, 110)

    return () => window.clearTimeout(timer)
  }, [availableEntities, gameState.route, sealedRooms])

  const handleTap = (event: PointerEvent<SVGSVGElement>) => {
    event.currentTarget.focus()
    const matrix = event.currentTarget.getScreenCTM()

    if (!matrix) {
      return
    }

    const point = event.currentTarget.createSVGPoint()
    point.x = event.clientX
    point.y = event.clientY
    const localPoint = point.matrixTransform(matrix.inverse())
    const localTile = isoPickTile(metrics, localPoint)

    if (!projection.zoneAt(localTile)) {
      return
    }

    navigateToForumPoint(projection.localToWorld(localTile))
  }

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) {redoForumStationEdit()} else {undoForumStationEdit()}

      return
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
      event.preventDefault()
      redoForumStationEdit()

      return
    }

    const steps: Record<string, TilePoint> = {
      ArrowUp: { x: 0, y: -1 }, w: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 }, s: { x: 0, y: 1 },
      ArrowLeft: { x: -1, y: 0 }, a: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, d: { x: 1, y: 0 }
    }

    const step = steps[event.key]

    if (!step) {
      return
    }

    event.preventDefault()

    if (activeEntity) {moveForumEntity(activeEntity.id, step)}
    else {moveForumOneTile(step)}
  }

  const displayedRoute = activeEntity
    ? activeEntity.route.length ? [activeEntity.position, ...activeEntity.route] : []
    : gameState.route.length ? [gameState.position, ...gameState.route] : []

  const routeTiles = displayedRoute.map(point => projection.worldToLocal(point))

  const currentRoomName = currentZone ? presentationByZone[currentZone]?.name : undefined
  const currentRoomId = Object.entries(forumWorld.zoneIdByDesignId).find(([, zoneId]) => zoneId === currentZone)?.[0]
  const destination = activeEntity?.destination ?? gameState.destination
  const targetZone = destination ? projection.zoneAt(projection.worldToLocal(destination)) : null
  const targetRoom = targetZone ? presentationByZone[targetZone]?.name : undefined
  const targetRoomId = targetZone ? Object.entries(forumWorld.zoneIdByDesignId).find(([, zoneId]) => zoneId === targetZone)?.[0] : null

  // The activity readout. Every posture traces back to a real Bridge signal.
  const readings = useMemo(() => {
    const result: Record<string, ActivityReading> = {}

    for (const entity of availableEntities) {
      const entityZone = projection.zoneAt(projection.worldToLocal(entity.position))
      const entityRoomId = entityZone
        ? Object.entries(forumWorld.zoneIdByDesignId).find(([, zoneId]) => zoneId === entityZone)?.[0]
        : null

      // While working, the unit belongs to its task's room, wherever it stands.
      const taskRoomId = isActiveTaskState(entity.taskState) ? entity.taskRoomId ?? null : null
      const dutyZone = (taskRoomId ? forumWorld.zoneIdByDesignId[taskRoomId] : null) ?? entityZone
      const dutyRoomId = taskRoomId ?? entityRoomId

      result[entity.id] = readActivity({
        available: entity.available,
        taskState: entity.taskState,
        fixtureRole: dutyZone ? fixtureRoleForRoom(projection, dutyZone) : null,
        destinationSealed: Boolean(dutyRoomId && sealedRooms.includes(dutyRoomId))
      })
    }

    return result
  }, [availableEntities, forumWorld.zoneIdByDesignId, projection, sealedRooms])

  const updateSelectedProp = (update: (prop: NonNullable<typeof selectedProp>) => NonNullable<typeof selectedProp>) => {
    if (!selectedPropId) {return { ok: false as const, message: 'Choose a prop first.' }}

    return editForumStation(station => ({
      ...station,
      props: station.props.map(prop => prop.id === selectedPropId
        ? { ...prop, ...update(prop) }
        : prop)
    }))
  }

  const moveSelectedProp = (step: TilePoint) => {
    if (!selectedPropId) {return}

    const result = updateSelectedProp(prop => ({ ...prop, x: prop.x + step.x, y: prop.y + step.y }))

    setEditMessage(result.ok ? 'Layout saved.' : result.message)
  }

  const addProp = () => {
    let index = 1
    const station = forumWorld.station
    const ids = new Set(station.props.map(prop => prop.id))
    const occupied = new Set(entities.map(entity => pointKey(entity.position)))
    occupied.add(pointKey(gameState.position))
    const candidates: TilePoint[] = []

    for (let y = 0; y < projection.rows; y++) {
      for (let x = 0; x < projection.cols; x++) {
        const local = { x, y }

        if (!projection.roomIds.includes(projection.zoneAt(local) ?? '') || !projection.isWalkable(local)) {continue}
        const point = projection.localToWorld(local)

        if (pointKey(point) !== pointKey(forumWorld.spawn) && !occupied.has(pointKey(point))) {candidates.push(point)}
      }
    }

    candidates.sort((a, b) => Math.abs(a.x - activePosition.x) + Math.abs(a.y - activePosition.y)
      - Math.abs(b.x - activePosition.x) - Math.abs(b.y - activePosition.y))
    const position = candidates[0]

    if (!position) {
      setEditMessage('There is no free room tile for another prop.')

      return
    }

    while (ids.has(`forum-prop-${index}`)) {index++}
    const propId = `forum-prop-${index}`
    const result = editForumStation(current => ({
      ...current,
      props: [...current.props, {
        id: propId,
        type: 'forum-fixture',
        x: position.x,
        y: position.y,
        width: 1,
        height: 1,
        blocksMovement: false
      }]
    }))

    if (result.ok) {setSelectedPropId(propId)}
    setEditMessage(result.ok ? 'Added a prop. Set its size and movement blocking, then place it.' : result.message)
  }

  const removeSelectedProp = () => {
    if (!selectedPropId) {return}

    const result = editForumStation(station => ({ ...station, props: station.props.filter(prop => prop.id !== selectedPropId) }))

    if (result.ok) {setSelectedPropId(null)}
    setEditMessage(result.ok ? 'Removed the selected prop.' : result.message)
  }

  const editSelectedRoom = (update: (room: NonNullable<typeof selectedRoom>) => NonNullable<typeof selectedRoom>) => {
    if (!selectedRoomId || !selectedRoom) {return { ok: false as const, message: 'Choose a room first.' }}
    return editForumStation(station => ({
      ...station,
      rooms: { ...station.rooms, [selectedRoomId]: update(station.rooms[selectedRoomId]!) }
    }))
  }

  const moveSelectedRoom = (step: TilePoint) => {
    const result = editSelectedRoom(room => ({ ...room, rects: room.rects.map(rect => ({
      x1: rect.x1 + step.x, y1: rect.y1 + step.y, x2: rect.x2 + step.x, y2: rect.y2 + step.y
    })) }))
    setEditMessage(result.ok ? 'Room moved and saved.' : result.message)
  }

  const resizeSelectedRoom = (axis: 'width' | 'height', delta: number) => {
    const result = editSelectedRoom(room => ({ ...room, rects: room.rects.map(rect => {
      const attachedAtEnd = forumWorld.station.order.some(otherId => otherId !== room.id
        && forumWorld.station.rooms[otherId]?.rects.some(other => axis === 'width'
          ? other.x1 - 1 === rect.x2 && other.y1 <= rect.y2 && other.y2 >= rect.y1
          : other.y1 - 1 === rect.y2 && other.x1 <= rect.x2 && other.x2 >= rect.x1))
      return axis === 'width'
        ? { ...rect, x1: rect.x1 + (attachedAtEnd ? -delta : 0), x2: rect.x2 + (attachedAtEnd ? 0 : delta) }
        : { ...rect, y1: rect.y1 + (attachedAtEnd ? -delta : 0), y2: rect.y2 + (attachedAtEnd ? 0 : delta) }
    }) }))
    setEditMessage(result.ok ? 'Room resized and saved.' : result.message)
  }

  const addTopology = (kind: 'hab' | 'corridor') => {
    let id = `r${forumWorld.station._nid}`
    while (forumWorld.station.rooms[id]) { id = `r${Number(id.slice(1)) + 1}` }
    const anchors = selectedRoom?.rects ?? forumWorld.station.order.flatMap(roomId => forumWorld.station.rooms[roomId]?.rects ?? [])
    if (!anchors.length) {setEditMessage('Choose a room beside which to add this footprint.'); return}
    const width = kind === 'corridor' ? 4 : 5
    const height = kind === 'corridor' ? 4 : 5
    const candidates = anchors.flatMap(anchor => [
      { x1: anchor.x2 + 1, x2: anchor.x2 + width, y1: Math.floor((anchor.y1 + anchor.y2 - height + 1) / 2), y2: Math.floor((anchor.y1 + anchor.y2 - height + 1) / 2) + height - 1 },
      { x1: anchor.x1 - width, x2: anchor.x1 - 1, y1: Math.floor((anchor.y1 + anchor.y2 - height + 1) / 2), y2: Math.floor((anchor.y1 + anchor.y2 - height + 1) / 2) + height - 1 },
      { y1: anchor.y2 + 1, y2: anchor.y2 + height, x1: Math.floor((anchor.x1 + anchor.x2 - width + 1) / 2), x2: Math.floor((anchor.x1 + anchor.x2 - width + 1) / 2) + width - 1 },
      { y1: anchor.y1 - height, y2: anchor.y1 - 1, x1: Math.floor((anchor.x1 + anchor.x2 - width + 1) / 2), x2: Math.floor((anchor.x1 + anchor.x2 - width + 1) / 2) + width - 1 }
    ])
    const room: StationRoom = { id, kind, name: kind === 'corridor' ? `Passage ${id}` : `Room ${id}`, rects: [], floorStyle: 'hull', floorMat: null, wallStyle: null, wallMat: null, hullStyle: null, hullMat: null, tier: 0, floorPaint: {} }
    const rect = candidates.find(candidate => {
      try {createForumWorld(1, undefined, { ...forumWorld.station, rooms: { ...forumWorld.station.rooms, [id]: { ...room, rects: [candidate] } }, order: [...forumWorld.station.order, id] }); return true}
      catch {return false}
    })
    if (!rect) {setEditMessage('No valid connected footprint fits beside the selected room.'); return}
    const result = editForumStation(station => ({
      ...station, _nid: station._nid + 1,
      rooms: { ...station.rooms, [id]: { ...room, rects: [rect] } },
      order: [...station.order, id]
    }))
    if (result.ok) {setSelectedRoomId(id)}
    setEditMessage(result.ok ? `${kind === 'corridor' ? 'Corridor' : 'Room'} added.` : result.message)
  }

  const removeSelectedRoom = () => {
    if (!selectedRoomId || selectedRoomId === forumWorld.station.meta.spawnRoomId) {setEditMessage('The spawn room cannot be removed.'); return}
    const result = editForumStation(station => {
      const rooms = { ...station.rooms }
      delete rooms[selectedRoomId]
      return { ...station, rooms, order: station.order.filter(id => id !== selectedRoomId) }
    })
    if (result.ok) {setSelectedRoomId(null)}
    setEditMessage(result.ok ? 'Room removed.' : result.message)
  }

  const saveSelectedRoomName = () => {
    const name = roomNameDraft.trim()
    if (!name || name.length > 64) {setEditMessage('Room names must be between 1 and 64 characters.'); return}
    const result = editSelectedRoom(room => ({ ...room, name }))
    setEditMessage(result.ok ? 'Room name saved.' : result.message)
  }

  return (
    <div className="spqr-game-level">
      <div className="spqr-game-level-heading">
        <div>
          <span>WORLD I · NAVIGATION PREVIEW</span>
          <strong>The Colosseum</strong>
        </div>
        <p>Select an agent in Party or the task dock. Click a floor tile to route it; focus the map and use arrows or WASD to step it one tile. The view is isometric, so a step reads diagonally on screen.</p>
      </div>
      <details className="spqr-game-layout-editor">
        <summary onClick={() => setEditorOpen(!editorOpen)}>Edit Colosseum layout</summary>
        {editorOpen && <div>
          <label>
            Room or corridor
            <select aria-label="Select Colosseum room or corridor" onChange={event => setSelectedRoomId(event.target.value || null)} value={selectedRoomId ?? ''}>
              <option value="">Choose a footprint</option>
              {forumWorld.station.order.map(id => <option key={id} value={id}>{forumWorld.station.rooms[id]?.name ?? id}</option>)}
            </select>
          </label>
          <button onClick={() => addTopology('hab')}>Add room</button>
          <button onClick={() => addTopology('corridor')}>Add corridor</button>
          <button disabled={!selectedRoom || selectedRoomId === forumWorld.station.meta.spawnRoomId} onClick={removeSelectedRoom}>Remove footprint</button>
          {selectedRoom && <div aria-label="Configure selected room or corridor" role="group">
            <label>
              Name
              <input aria-label="Footprint name" maxLength={64} onChange={event => setRoomNameDraft(event.target.value)} value={roomNameDraft} />
            </label>
            <button disabled={!roomNameDraft.trim() || roomNameDraft.trim() === selectedRoom.name} onClick={saveSelectedRoomName}>Save name</button>
            <button aria-label="Increase footprint width" onClick={() => resizeSelectedRoom('width', 1)}>Width +</button>
            <button aria-label="Decrease footprint width" onClick={() => resizeSelectedRoom('width', -1)}>Width −</button>
            <button aria-label="Increase footprint height" onClick={() => resizeSelectedRoom('height', 1)}>Height +</button>
            <button aria-label="Decrease footprint height" onClick={() => resizeSelectedRoom('height', -1)}>Height −</button>
            <button aria-label="Move footprint left" onClick={() => moveSelectedRoom({ x: -1, y: 0 })}>←</button>
            <button aria-label="Move footprint up" onClick={() => moveSelectedRoom({ x: 0, y: -1 })}>↑</button>
            <button aria-label="Move footprint down" onClick={() => moveSelectedRoom({ x: 0, y: 1 })}>↓</button>
            <button aria-label="Move footprint right" onClick={() => moveSelectedRoom({ x: 1, y: 0 })}>→</button>
          </div>}
          <label>
            Prop
            <select aria-label="Select Colosseum prop" onChange={event => setSelectedPropId(event.target.value || null)} value={selectedPropId ?? ''}>
              <option value="">Choose a prop</option>
              {projection.props.map(prop => <option key={prop.id} value={prop.id}>{prop.type} · {prop.id}</option>)}
            </select>
          </label>
          <button onClick={addProp}>Add prop</button>
          <button disabled={!selectedProp} onClick={removeSelectedProp}>Remove prop</button>
          {selectedProp && <div aria-label="Configure selected prop" role="group">
            <button aria-label="Increase prop width" onClick={() => {
              const result = updateSelectedProp(prop => ({ ...prop, width: prop.width + 1 }))
              setEditMessage(result.ok ? 'Layout saved.' : result.message)
            }}>Width +</button>
            <button aria-label="Decrease prop width" disabled={selectedProp.width <= 1} onClick={() => {
              const result = updateSelectedProp(prop => ({ ...prop, width: prop.width - 1 }))
              setEditMessage(result.ok ? 'Layout saved.' : result.message)
            }}>Width −</button>
            <button aria-label="Increase prop height" onClick={() => {
              const result = updateSelectedProp(prop => ({ ...prop, height: prop.height + 1 }))
              setEditMessage(result.ok ? 'Layout saved.' : result.message)
            }}>Height +</button>
            <button aria-label="Decrease prop height" disabled={selectedProp.height <= 1} onClick={() => {
              const result = updateSelectedProp(prop => ({ ...prop, height: prop.height - 1 }))
              setEditMessage(result.ok ? 'Layout saved.' : result.message)
            }}>Height −</button>
            <button aria-pressed={selectedProp.blocksMovement} onClick={() => {
              const result = updateSelectedProp(prop => ({ ...prop, blocksMovement: !prop.blocksMovement }))
              setEditMessage(result.ok ? 'Layout saved.' : result.message)
            }}>Blocks movement</button>
          </div>}
          <div aria-label="Move selected prop" role="group">
            <button aria-label="Move prop left" disabled={!selectedProp} onClick={() => moveSelectedProp({ x: -1, y: 0 })}>←</button>
            <button aria-label="Move prop up" disabled={!selectedProp} onClick={() => moveSelectedProp({ x: 0, y: -1 })}>↑</button>
            <button aria-label="Move prop down" disabled={!selectedProp} onClick={() => moveSelectedProp({ x: 0, y: 1 })}>↓</button>
            <button aria-label="Move prop right" disabled={!selectedProp} onClick={() => moveSelectedProp({ x: 1, y: 0 })}>→</button>
          </div>
          <button disabled={!stationHistory.past.length} onClick={() => {undoForumStationEdit(); setEditMessage('Undid the last layout edit.')}}>Undo</button>
          <button disabled={!stationHistory.future.length} onClick={() => {redoForumStationEdit(); setEditMessage('Redid the last layout edit.')}}>Redo</button>
          <button onClick={() => {resetForumStation(); setEditMessage('Restored the authored Colosseum layout.')}}>Reset layout</button>
          <p aria-live="polite">{editMessage ?? 'Move props one tile at a time. Invalid placements are rejected.'}</p>
        </div>}
      </details>
      <ForumIsoStage
        destination={destination ? projection.worldToLocal(destination) : null}
        label="Playable navigation preview of the Colosseum level"
        localUnit={localUnit}
        metrics={metrics}
        onKeyDown={handleKeyDown}
        onTap={handleTap}
        presentationByZone={presentationByZone}
        route={routeTiles}
        scene={scene}
        showLocalPreview={!availableEntities.length}
        spawn={localSpawn}
      >
        <ForumEntityOverlay
          activeEntityId={activeEntityId}
          entities={availableEntities}
          metrics={metrics}
          projection={projection}
          readings={readings}
        />
      </ForumIsoStage>
      <div aria-live="polite" className="spqr-game-level-status">
        <span>{activeEntity ? `${activeEntity.agentId} · ${currentRoomName ?? '—'}` : `LOCAL PREVIEW · ${currentRoomName ?? '—'}`}{currentRoomId && sealedRooms.includes(currentRoomId) ? ' · SEALED' : ''}</span>
        <span>{navigationMessage ?? (targetRoom ? `${targetRoomId && sealedRooms.includes(targetRoomId) ? 'SEALED · ' : ''}ROUTE · ${targetRoom}` : 'ROUTE · SELECT A TILE')}</span>
        {unplacedFixtures.length > 0 && <span>
          {unplacedFixtures.length} new {unplacedFixtures.length === 1 ? 'item needs' : 'items need'} space: {unplacedFixtures.join(', ')} — place {unplacedFixtures.length === 1 ? 'it' : 'them'} in Edit Colosseum layout
        </span>}
      </div>
    </div>
  )
}
