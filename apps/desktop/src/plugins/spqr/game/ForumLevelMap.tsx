import { useStore } from '@nanostores/react'

import { $forumActiveEntityId, $forumEntities } from './entities'
import { $forumWorld } from './model/forum-store'
import { ForumEntityOverlay } from './ForumEntityOverlay'
import { $forumGameState } from './navigation'

/** Small schematic rendered from the same projected geometry used by the level model. */
export function ForumLevelMap() {
  const forumWorld = useStore($forumWorld)
  const { projection, presentationByZone } = forumWorld
  const gameState = useStore($forumGameState)
  const entities = useStore($forumEntities)
  const availableEntities = entities.filter(entity => entity.available)
  const activeEntityId = useStore($forumActiveEntityId)
  const { cols, rows, zones, allRects, doorSeams, worldToLocal } = projection
  const spawn = worldToLocal(forumWorld.spawn)

  return (
    <svg
      aria-label="Live Forum overview with rooms, current route, and active unit location"
      className="spqr-forum-map-svg"
      role="img"
      viewBox={`0 0 ${cols} ${rows}`}
    >
      <rect fill="#171817" height={rows} width={cols} x={0} y={0} />
      {allRects.map(rect => {
        const visual = presentationByZone[rect.zoneId]
        const isCorridor = visual?.kind === 'corridor'

        return (
          <rect
            fill={visual?.floorPalette[0] ?? '#82745b'}
            height={rect.y2 - rect.y1 + 1}
            key={`${rect.zoneId}:${rect.x1},${rect.y1}`}
            rx={0.12}
            stroke={visual?.wallPalette[0] ?? '#514638'}
            strokeWidth={isCorridor ? 0.14 : 0.18}
            width={rect.x2 - rect.x1 + 1}
            x={rect.x1}
            y={rect.y1}
          />
        )
      })}
      {doorSeams.map(([from, to]) => {
        const horizontalSeam = from.y !== to.y
        const x = horizontalSeam ? from.x : Math.min(from.x, to.x) + 1
        const y = horizontalSeam ? Math.min(from.y, to.y) + 1 : from.y

        return (
          <line
            key={`seam:${from.x},${from.y}:${to.x},${to.y}`}
            stroke="#f0c86e"
            strokeOpacity={0.78}
            strokeWidth={0.12}
            x1={x}
            x2={x + (horizontalSeam ? 1 : 0)}
            y1={y}
            y2={y + (horizontalSeam ? 0 : 1)}
          />
        )
      })}
      {Object.entries(zones).map(([zoneId, bounds]) => {
        const visual = presentationByZone[zoneId]

        if (!visual || visual.kind === 'corridor') {return null}
        const width = bounds.x2 - bounds.x1 + 1
        const height = bounds.y2 - bounds.y1 + 1
        const x = (bounds.x1 + bounds.x2 + 1) / 2
        const y = (bounds.y1 + bounds.y2 + 1) / 2

        return (
          <text
            dominantBaseline="middle"
            fill="#fff0d0"
            fontFamily="ui-monospace, monospace"
            fontSize={0.85}
            key={`label:${zoneId}`}
            paintOrder="stroke"
            stroke="#241b16"
            strokeWidth={0.12}
            textAnchor="middle"
            textLength={Math.min(width - 0.6, visual.name.length * 0.62)}
            x={x}
            y={y}
          >
            {visual.name.toUpperCase()}
          </text>
        )
      })}
      {!availableEntities.length && <>
        <circle cx={spawn.x + 0.5} cy={spawn.y + 0.5} fill="#8d302e" r={0.34} stroke="#f4dfae" strokeWidth={0.12} />
        <circle cx={spawn.x + 0.5} cy={spawn.y + 0.5} fill="#f4dfae" r={0.1} />
      </>}
      {!availableEntities.length && gameState.route.length > 0 && (
        <polyline
          fill="none"
          points={[gameState.position, ...gameState.route]
            .map(point => worldToLocal(point))
            .map(point => `${point.x + 0.5},${point.y + 0.5}`)
            .join(' ')}
          stroke="#f0c86e"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity={0.85}
          strokeWidth={0.35}
        />
      )}
      {!availableEntities.length && gameState.destination && (() => {
        const point = worldToLocal(gameState.destination)

        return <circle cx={point.x + 0.5} cy={point.y + 0.5} fill="none" r={0.8} stroke="#f0c86e" strokeWidth={0.3} />
      })()}
      {!availableEntities.length && (() => {
        const point = worldToLocal(gameState.position)

        return <circle cx={point.x + 0.5} cy={point.y + 0.5} fill="#f4c451" r={0.7} stroke="#fff5d9" strokeWidth={0.25} />
      })()}
      <ForumEntityOverlay activeEntityId={activeEntityId} entities={availableEntities} projection={projection} scale="overview" />
    </svg>
  )
}
