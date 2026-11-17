import type { ActivityReading } from './activity'
import type { ForumEntity } from './entities'
import type { StationProjection } from './model/station'
import { type IsoMetrics, isoTileCenter } from './render/iso'

export type ForumEntityRenderModel = {
  entity: ForumEntity
  x: number
  y: number
  color: string
  selected: boolean
  route: Array<{ x: number; y: number }>
  destination: { x: number; y: number } | null
  reading: ActivityReading | null
}

/** Ground ring colour per posture, so the readout is legible without text. */
const POSTURE_TINT: Record<string, string> = {
  laborans: '#7fc98a',
  disponibilis: '#8fb8d8',
  perfectus: '#c9b86a',
  impeditus: '#d87a5a',
  defessus: '#8d302e',
  recusat: '#9a6f8f',
  vacans: '#8a8f98',
  solitarius: '#8a8f98',
  clausus: '#5c5f66',
  absens: '#4a4d52',
  incognitus: '#b07fc9'
}

/**
 * Renderer boundary for game units, now projected isometrically.
 *
 * The level model supplies stable identity, world position, route, destination
 * and activity; this draws them. Sprites can replace the symbols below without
 * taking ownership of movement, posture or bridge state. Every unit draws a
 * contact shadow in the floor plane and an upright body above it, so a unit is
 * grounded without ever being hidden.
 */
export function ForumEntityOverlay({
  entities,
  activeEntityId,
  projection,
  metrics,
  readings,
  scale = 'level'
}: {
  entities: ForumEntity[]
  activeEntityId: string | null
  projection: StationProjection
  metrics: IsoMetrics
  readings?: Record<string, ActivityReading>
  scale?: 'level' | 'overview'
}) {
  // Big enough to pick out at the widest zoom; the name tag says who it is.
  const size = 7
  const stroke = scale === 'overview' ? 2 : 1.5

  return <g aria-label="Colosseum agent units" className={`spqr-entity-overlay spqr-entity-overlay-${scale}`}>
    {entities.map(entity => {
      const point = isoTileCenter(metrics, projection.worldToLocal(entity.position))

      const route = entity.route.length
        ? [entity.position, ...entity.route].map(item => isoTileCenter(metrics, projection.worldToLocal(item)))
        : []

      const targetLocal = entity.destination ? projection.worldToLocal(entity.destination) : null
      const colorIndex = Array.from(entity.id).reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360
      const reading = readings?.[entity.id] ?? null

      const model: ForumEntityRenderModel = {
        entity,
        x: point.x,
        y: point.y,
        color: `hsl(${colorIndex} 72% 64%)`,
        selected: entity.id === activeEntityId,
        route,
        destination: targetLocal ? isoTileCenter(metrics, targetLocal) : null,
        reading
      }

      const { x, y, color, selected } = model
      const tint = reading ? POSTURE_TINT[reading.posture] ?? color : color
      const describedAs = reading
        ? `${entity.slot} ${entity.agentId} — ${reading.label} (${reading.latin})`
        : `${entity.slot} ${entity.agentId}`

      return <g aria-label={describedAs} data-entity-id={entity.id} data-posture={reading?.posture ?? 'unknown'} key={entity.id}>
        {model.route.length > 1 && <polyline
          fill="none"
          points={model.route.map(item => `${item.x},${item.y}`).join(' ')}
          stroke={color}
          strokeDasharray={scale === 'overview' ? '5 4' : '4 3'}
          strokeWidth={stroke}
          vectorEffect="non-scaling-stroke"
        />}
        {model.destination && <circle
          cx={model.destination.x}
          cy={model.destination.y}
          fill="none"
          r={size * 1.4}
          stroke={color}
          strokeWidth={stroke}
          vectorEffect="non-scaling-stroke"
        />}
        {/* Contact shadow sits in the floor plane and is allowed to be occluded. */}
        <ellipse cx={x} cy={y} fill="#1a1712" fillOpacity={0.4} rx={size} ry={size / 2} />
        {/* Posture ring: the readout, in the ground plane like an RTS selection ring. */}
        <ellipse
          cx={x}
          cy={y}
          fill="none"
          rx={size * 1.25}
          ry={size * 0.625}
          stroke={tint}
          strokeOpacity={selected ? 1 : 0.75}
          strokeWidth={selected ? stroke * 2 : stroke}
          vectorEffect="non-scaling-stroke"
        />
        {/* Upright body, drawn above the ground plane so it is never hidden. */}
        <circle
          cx={x}
          cy={y - size * 1.6}
          fill={color}
          r={selected ? size : size * 0.8}
          stroke={selected ? '#fff5d9' : '#29251d'}
          strokeWidth={stroke}
          vectorEffect="non-scaling-stroke"
        />
        {scale === 'level' && <text
          className="spqr-entity-name"
          fill="#fff5d9"
          fontFamily="ui-monospace, monospace"
          fontSize={7}
          paintOrder="stroke"
          pointerEvents="none"
          stroke="#1a1712"
          strokeWidth={2.5}
          textAnchor="middle"
          x={x}
          y={y - size * 2.9}
        >{entity.agentId}</text>}
      </g>
    })}
  </g>
}
