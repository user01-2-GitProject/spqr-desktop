import { useStore } from '@nanostores/react'
import { type KeyboardEvent, type PointerEvent, useEffect, useMemo } from 'react'

import forumTravertineFloor from './design/assets/forum-travertine-floor-v1.png'
import { $forumActiveEntityId, $forumEntities, advanceForumEntity, forumRoomIdAt, moveForumEntity, routeForumEntityTo } from './entities'
import { $forumSealedRooms } from './doors'
import { FORUM_WORLD } from './model/forum'
import { ForumEntityOverlay } from './ForumEntityOverlay'
import type { TilePoint } from './model/station'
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

const forumWorld = FORUM_WORLD

function pointKey(point: TilePoint) {
  return `${point.x},${point.y}`
}

function roomCenter(bounds: { x1: number; y1: number; x2: number; y2: number }): TilePoint {
  return { x: Math.floor((bounds.x1 + bounds.x2) / 2), y: Math.floor((bounds.y1 + bounds.y2) / 2) }
}

const ROOM_DEFINITIONS = Object.entries(forumWorld.zoneIdByDesignId)
  .map(([designId, zoneId]) => ({
    designId,
    zoneId,
    presentation: forumWorld.presentationByZone[zoneId],
    bounds: forumWorld.projection.zones[zoneId]
  }))
  .filter(item => item.presentation?.kind !== 'corridor' && item.bounds)

const WORLD_TARGETS = ROOM_DEFINITIONS.map(item => ({
  ...item,
  center: forumWorld.projection.localToWorld(roomCenter(item.bounds))
}))

const LOCAL_SPAWN = forumWorld.projection.worldToLocal(forumWorld.spawn)

export function ForumLevelView() {
  const { projection, presentationByZone } = forumWorld
  const gameState = useStore($forumGameState)
  const navigationMessage = useStore($forumNavigationMessage)
  const navigationRequest = useStore($forumNavigationRequest)
  const sealedRooms = useStore($forumSealedRooms)
  const entities = useStore($forumEntities)
  const availableEntities = useMemo(() => entities.filter(entity => entity.available), [entities])
  const activeEntityId = useStore($forumActiveEntityId)
  const activeEntity = availableEntities.find(entity => entity.id === activeEntityId)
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
  }, [activeEntity, navigationRequest, projection])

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

  return (
    <div className="spqr-game-level">
      <div className="spqr-game-level-heading">
        <div>
          <span>WORLD I · NAVIGATION PREVIEW</span>
          <strong>The Forum</strong>
        </div>
        <p>Select a bot in Party or the task dock. Click a floor tile to route it; focus the map and use arrows or WASD to move it.</p>
      </div>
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
        {WORLD_TARGETS.map(target => {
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
        {destination && <circle cx={projection.worldToLocal(destination).x + 0.5} cy={projection.worldToLocal(destination).y + 0.5} fill="none" r={0.33} stroke="#f0c86e" strokeWidth={0.1} />}
        {displayedRoute.length > 0 && routePoints && <polyline fill="none" points={routePoints} stroke="#f0c86e" strokeLinecap="round" strokeLinejoin="round" strokeOpacity={0.8} strokeWidth={0.18} />}
        {!availableEntities.length && <>
          <circle cx={LOCAL_SPAWN.x + 0.5} cy={LOCAL_SPAWN.y + 0.5} fill="#8d302e" r={0.32} stroke="#f3db9b" strokeWidth={0.12} />
          <circle cx={LOCAL_SPAWN.x + 0.5} cy={LOCAL_SPAWN.y + 0.5} fill="#f3db9b" r={0.1} />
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
