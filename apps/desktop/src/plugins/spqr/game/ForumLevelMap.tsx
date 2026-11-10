import { useStore } from '@nanostores/react'
import { useMemo } from 'react'

import { $forumActiveEntityId, $forumEntities } from './entities'
import { $forumWorld } from './model/forum-store'
import { ForumEntityOverlay } from './ForumEntityOverlay'
import { $forumGameState } from './navigation'
import { buildForumIsoScene } from './render/forum-iso-scene'
import { createIsoMetrics, isoTileCenter } from './render/iso'

/**
 * The overview: the same projected geometry as the level, drawn small. This is
 * the Forum's minimap, so it shares the isometric projection rather than
 * presenting a second, contradicting view of the same world.
 */
export function ForumLevelMap() {
  const forumWorld = useStore($forumWorld)
  const { projection, presentationByZone } = forumWorld
  const gameState = useStore($forumGameState)
  const entities = useStore($forumEntities)
  const availableEntities = entities.filter(entity => entity.available)
  const activeEntityId = useStore($forumActiveEntityId)
  const metrics = useMemo(() => createIsoMetrics({ tileSize: projection.tileSize }), [projection.tileSize])
  const scene = useMemo(
    () => buildForumIsoScene(projection, presentationByZone, metrics),
    [projection, presentationByZone, metrics]
  )
  const spawnAt = isoTileCenter(metrics, projection.worldToLocal(forumWorld.spawn))
  const unitAt = isoTileCenter(metrics, projection.worldToLocal(gameState.position))
  const showLocalPreview = !availableEntities.length

  return (
    <svg
      aria-label="Live Forum overview with rooms, current route, and active unit location"
      className="spqr-forum-map-svg"
      role="img"
      viewBox={scene.viewBox}
    >
      <rect fill="#171817" height={scene.height} width={scene.width} x={-scene.width} y={-scene.height} />
      {scene.floors.map(floor => (
        <path
          d={floor.path}
          fill={floor.fill}
          key={`floor:${floor.zoneId}:${floor.path.slice(0, 24)}`}
          stroke={floor.stroke}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {scene.walls.filter(wall => wall.kind === 'back').map(wall => {
        const [from, to] = wall.base

        return (
          <line
            key={`wall:${wall.zoneId}:${wall.face}:${from.x},${from.y}`}
            stroke={presentationByZone[wall.zoneId]?.wallPalette[0] ?? '#b7a27a'}
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
            x1={from.x}
            x2={to.x}
            y1={from.y}
            y2={to.y}
          />
        )
      })}
      {scene.seams.map(seam => (
        <line
          key={`seam:${seam.key}`}
          stroke="#f0c86e"
          strokeOpacity={0.78}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          x1={seam.from.x}
          x2={seam.to.x}
          y1={seam.from.y}
          y2={seam.to.y}
        />
      ))}
      {scene.labels.map(label => (
        <text
          dominantBaseline="middle"
          fill="#fff0d0"
          fontFamily="ui-monospace, monospace"
          fontSize={12}
          key={`label:${label.zoneId}`}
          paintOrder="stroke"
          stroke="#241b16"
          strokeWidth={3}
          textAnchor="middle"
          x={label.at.x}
          y={label.at.y}
        >
          {label.name.toUpperCase()}
        </text>
      ))}
      {showLocalPreview && <>
        <circle cx={spawnAt.x} cy={spawnAt.y} fill="#8d302e" r={8} stroke="#f4dfae" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        <circle cx={spawnAt.x} cy={spawnAt.y} fill="#f4dfae" r={3} />
        {gameState.route.length > 0 && (
          <polyline
            fill="none"
            points={[gameState.position, ...gameState.route]
              .map(point => isoTileCenter(metrics, projection.worldToLocal(point)))
              .map(point => `${point.x},${point.y}`)
              .join(' ')}
            stroke="#f0c86e"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={0.85}
            strokeWidth={4}
            vectorEffect="non-scaling-stroke"
          />
        )}
        {gameState.destination && (() => {
          const at = isoTileCenter(metrics, projection.worldToLocal(gameState.destination))

          return <circle cx={at.x} cy={at.y} fill="none" r={14} stroke="#f0c86e" strokeWidth={3} vectorEffect="non-scaling-stroke" />
        })()}
        <circle cx={unitAt.x} cy={unitAt.y} fill="#f4c451" r={11} stroke="#fff5d9" strokeWidth={3} vectorEffect="non-scaling-stroke" />
      </>}
      <ForumEntityOverlay
        activeEntityId={activeEntityId}
        entities={availableEntities}
        metrics={metrics}
        projection={projection}
        scale="overview"
      />
    </svg>
  )
}
