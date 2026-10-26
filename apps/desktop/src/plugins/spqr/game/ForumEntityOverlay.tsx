import type { ForumEntity } from './entities'
import type { StationProjection } from './model/station'

export type ForumEntityRenderModel = {
  entity: ForumEntity
  x: number
  y: number
  color: string
  selected: boolean
  route: Array<{ x: number; y: number }>
  destination: { x: number; y: number } | null
}

/**
 * Renderer boundary for game units. The level model supplies stable identity,
 * world position, route, destination, and activity. Pixel art can replace the
 * symbolic SVG below without taking ownership of movement or bridge state.
 */
export function ForumEntityOverlay({
  entities,
  activeEntityId,
  projection,
  scale = 'level'
}: {
  entities: ForumEntity[]
  activeEntityId: string | null
  projection: StationProjection
  scale?: 'level' | 'overview'
}) {
  const size = scale === 'overview' ? 1 : 0.4

  return <g aria-label="Forum agent units" className={`spqr-entity-overlay spqr-entity-overlay-${scale}`}>
    {entities.map(entity => {
      const point = projection.worldToLocal(entity.position)

      const route = entity.route.length
        ? [entity.position, ...entity.route].map(item => {
          const local = projection.worldToLocal(item)

          return { x: local.x + 0.5, y: local.y + 0.5 }
        })
        : []

      const targetLocal = entity.destination ? projection.worldToLocal(entity.destination) : null
      const colorIndex = Array.from(entity.id).reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360

      const model: ForumEntityRenderModel = {
        entity,
        x: point.x + 0.5,
        y: point.y + 0.5,
        color: `hsl(${colorIndex} 72% 64%)`,
        selected: entity.id === activeEntityId,
        route,
        destination: targetLocal ? { x: targetLocal.x + 0.5, y: targetLocal.y + 0.5 } : null
      }

      const { x, y, color, selected } = model

      return <g aria-label={`${entity.slot} ${entity.agentId}`} data-entity-id={entity.id} key={entity.id}>
        {model.route.length > 0 && <polyline
          fill="none"
          points={model.route.map(item => `${item.x},${item.y}`).join(' ')}
          stroke={color}
          strokeDasharray={scale === 'overview' ? '0.4 0.3' : '0.25 0.18'}
          strokeWidth={scale === 'overview' ? 0.28 : 0.14}
        />}
        {model.destination && <circle
          cx={model.destination.x}
          cy={model.destination.y}
          fill="none"
          r={scale === 'overview' ? 0.8 : 0.33}
          stroke={color}
          strokeWidth={size * 0.3}
        />}
        <circle
          cx={x}
          cy={y}
          fill={color}
          r={selected ? size * 0.7 : size * 0.55}
          stroke={selected ? '#fff5d9' : '#29251d'}
          strokeWidth={scale === 'overview' ? 0.2 : 0.08}
        />
      </g>
    })}
  </g>
}
