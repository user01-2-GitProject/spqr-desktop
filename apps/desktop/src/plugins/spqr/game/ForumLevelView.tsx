import { useStore } from '@nanostores/react'
import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useState } from 'react'

import forumTravertineFloor from './design/assets/forum-travertine-floor-v1.png'
import { $forumActiveEntityId, $forumEntities, advanceForumEntity, forumRoomIdAt, moveForumEntity, routeForumEntityTo } from './entities'
import { $forumSealedRooms } from './doors'
import { $forumStationHistory, $forumWorld, editForumStation, redoForumStationEdit, resetForumStation, undoForumStationEdit } from './model/forum-store'
import { createForumWorld } from './model/forum'
import { ForumEntityOverlay } from './ForumEntityOverlay'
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

function pointKey(point: TilePoint) {
  return `${point.x},${point.y}`
}

function roomCenter(bounds: { x1: number; y1: number; x2: number; y2: number }): TilePoint {
  return { x: Math.floor((bounds.x1 + bounds.x2) / 2), y: Math.floor((bounds.y1 + bounds.y2) / 2) }
}

export function ForumLevelView() {
  const forumWorld = useStore($forumWorld)
  const { projection, presentationByZone } = forumWorld
  const gameState = useStore($forumGameState)
  const navigationMessage = useStore($forumNavigationMessage)
  const navigationRequest = useStore($forumNavigationRequest)
  const sealedRooms = useStore($forumSealedRooms)
  const entities = useStore($forumEntities)
  const stationHistory = useStore($forumStationHistory)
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

  const handlePointerDown = (event: PointerEvent<SVGSVGElement>) => {
    event.currentTarget.focus()
    const matrix = event.currentTarget.getScreenCTM()

    if (!matrix) {
      return
    }

    const point = event.currentTarget.createSVGPoint()
    point.x = event.clientX
    point.y = event.clientY
    const localPoint = point.matrixTransform(matrix.inverse())
    const localTile = { x: Math.floor(localPoint.x), y: Math.floor(localPoint.y) }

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

  const routePoints = displayedRoute
    .map(point => projection.worldToLocal(point))
    .map(point => `${point.x + 0.5},${point.y + 0.5}`)
    .join(' ')

  const currentRoomName = currentZone ? presentationByZone[currentZone]?.name : undefined
  const currentRoomId = Object.entries(forumWorld.zoneIdByDesignId).find(([, zoneId]) => zoneId === currentZone)?.[0]
  const destination = activeEntity?.destination ?? gameState.destination
  const targetZone = destination ? projection.zoneAt(projection.worldToLocal(destination)) : null
  const targetRoom = targetZone ? presentationByZone[targetZone]?.name : undefined
  const targetRoomId = targetZone ? Object.entries(forumWorld.zoneIdByDesignId).find(([, zoneId]) => zoneId === targetZone)?.[0] : null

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
          <strong>The Forum</strong>
        </div>
        <p>Select a bot in Party or the task dock. Click a floor tile to route it; focus the map and use arrows or WASD to move it.</p>
      </div>
      <details className="spqr-game-layout-editor">
        <summary onClick={() => setEditorOpen(!editorOpen)}>Edit Forum layout</summary>
        {editorOpen && <div>
          <label>
            Room or corridor
            <select aria-label="Select Forum room or corridor" onChange={event => setSelectedRoomId(event.target.value || null)} value={selectedRoomId ?? ''}>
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
            <select aria-label="Select Forum prop" onChange={event => setSelectedPropId(event.target.value || null)} value={selectedPropId ?? ''}>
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
          <button onClick={() => {resetForumStation(); setEditMessage('Restored the authored Forum layout.')}}>Reset layout</button>
          <p aria-live="polite">{editMessage ?? 'Move props one tile at a time. Invalid placements are rejected.'}</p>
        </div>}
      </details>
      <svg
        aria-label="Playable navigation preview of the Forum level"
        className="spqr-game-level-map"
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        preserveAspectRatio="xMidYMid meet"
        role="application"
        tabIndex={0}
        viewBox={`0 0 ${projection.cols} ${projection.rows}`}
      >
        <defs>
          <pattern
            height={projection.rows}
            id="spqr-forum-floor-art"
            patternUnits="userSpaceOnUse"
            width={projection.cols}
            x={0}
            y={0}
          >
            <image
              height={projection.rows}
              href={forumTravertineFloor}
              preserveAspectRatio="none"
              width={projection.cols}
            />
          </pattern>
          <pattern height={1} id="spqr-forum-grid" patternUnits="userSpaceOnUse" width={1}>
            <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#171411" strokeOpacity="0.23" strokeWidth="0.035" />
          </pattern>
          <filter height="180%" id="spqr-forum-marker-glow" width="180%" x="-40%" y="-40%">
            <feGaussianBlur result="blur" stdDeviation="0.14" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        <rect fill="#171817" height={projection.rows} width={projection.cols} x={0} y={0} />
        {projection.allRects.map(rect => {
          const presentation = presentationByZone[rect.zoneId]
          const isCorridor = projection.corridorIds.includes(rect.zoneId)

          return (
            <g key={`${rect.zoneId}:${rect.x1},${rect.y1}`}>
              <rect
                fill={presentation?.floorPalette[0] ?? '#76674e'}
                height={rect.y2 - rect.y1 + 1}
                stroke={presentation?.wallPalette[0] ?? '#b7a27a'}
                strokeWidth={isCorridor ? 0.13 : 0.19}
                width={rect.x2 - rect.x1 + 1}
                x={rect.x1}
                y={rect.y1}
              />
              <rect
                fill="url(#spqr-forum-floor-art)"
                height={rect.y2 - rect.y1 + 1}
                opacity={0.28}
                pointerEvents="none"
                width={rect.x2 - rect.x1 + 1}
                x={rect.x1}
                y={rect.y1}
              />
              <rect
                fill="url(#spqr-forum-grid)"
                height={rect.y2 - rect.y1 + 1}
                pointerEvents="none"
                width={rect.x2 - rect.x1 + 1}
                x={rect.x1}
                y={rect.y1}
              />
            </g>
          )
        })}
        {projection.doorSeams.map(([from, to]) => {
          const horizontalSeam = from.y !== to.y
          const x = horizontalSeam ? from.x : Math.min(from.x, to.x) + 1
          const y = horizontalSeam ? Math.min(from.y, to.y) + 1 : from.y

          return (
            <line
              key={`door:${pointKey(from)}:${pointKey(to)}`}
              pointerEvents="none"
              stroke="#efd08a"
              strokeOpacity={0.9}
              strokeWidth={0.15}
              x1={x}
              x2={x + (horizontalSeam ? 1 : 0)}
              y1={y}
              y2={y + (horizontalSeam ? 0 : 1)}
            />
          )
        })}
        {worldTargets.map(target => {
          const bounds = target.bounds
          const width = bounds.x2 - bounds.x1 + 1
          const center = roomCenter(bounds)
          const label = target.presentation.name.toUpperCase()

          return (
            <text
              dominantBaseline="middle"
              fill="#fff0d0"
              fontFamily="ui-monospace, monospace"
              fontSize={0.78}
              key={`label:${target.zoneId}`}
              paintOrder="stroke"
              pointerEvents="none"
              stroke="#342820"
              strokeWidth={0.14}
              textAnchor="middle"
              textLength={Math.min(width - 0.75, label.length * 0.58)}
              x={center.x + 0.5}
              y={center.y + 0.5}
            >
              {label}
            </text>
          )
        })}
        {projection.props.map(prop => (
          <g aria-label={`${prop.type} prop`} key={`prop:${prop.id}`} pointerEvents="none">
            <rect
              fill={prop.blocksMovement ? '#5c3928' : '#7f755c'}
              fillOpacity={0.88}
              height={prop.height}
              stroke="#f0c86e"
              strokeOpacity={0.8}
              strokeWidth={0.11}
              width={prop.width}
              x={prop.x}
              y={prop.y}
            />
            <text fill="#fff0d0" fontFamily="ui-monospace, monospace" fontSize={Math.min(0.5, prop.height / 2)} pointerEvents="none" textAnchor="middle" x={prop.x + prop.width / 2} y={prop.y + prop.height / 2 + 0.15}>{prop.type.toUpperCase()}</text>
          </g>
        ))}
        {destination && <circle cx={projection.worldToLocal(destination).x + 0.5} cy={projection.worldToLocal(destination).y + 0.5} fill="none" r={0.33} stroke="#f0c86e" strokeWidth={0.1} />}
        {displayedRoute.length > 0 && routePoints && <polyline fill="none" points={routePoints} stroke="#f0c86e" strokeLinecap="round" strokeLinejoin="round" strokeOpacity={0.8} strokeWidth={0.18} />}
        {!availableEntities.length && <>
          <circle cx={localSpawn.x + 0.5} cy={localSpawn.y + 0.5} fill="#8d302e" r={0.32} stroke="#f3db9b" strokeWidth={0.12} />
          <circle cx={localSpawn.x + 0.5} cy={localSpawn.y + 0.5} fill="#f3db9b" r={0.1} />
          <circle cx={localUnit.x + 0.5} cy={localUnit.y + 0.5} fill="#f4c451" filter="url(#spqr-forum-marker-glow)" r={0.25} stroke="#fff5d9" strokeWidth={0.08} />
        </>}
        <ForumEntityOverlay activeEntityId={activeEntityId} entities={availableEntities} projection={projection} />
      </svg>
      <div aria-live="polite" className="spqr-game-level-status">
        <span>{activeEntity ? `${activeEntity.agentId} · ${currentRoomName ?? '—'}` : `LOCAL PREVIEW · ${currentRoomName ?? '—'}`}{currentRoomId && sealedRooms.includes(currentRoomId) ? ' · SEALED' : ''}</span>
        <span>{navigationMessage ?? (targetRoom ? `${targetRoomId && sealedRooms.includes(targetRoomId) ? 'SEALED · ' : ''}ROUTE · ${targetRoom}` : 'ROUTE · SELECT A TILE')}</span>
      </div>
    </div>
  )
}
