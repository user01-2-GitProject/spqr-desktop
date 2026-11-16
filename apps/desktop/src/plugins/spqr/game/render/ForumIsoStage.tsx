import type { KeyboardEvent, PointerEvent, ReactNode } from 'react'

import arenaSandTile from '../design/assets/colosseum-v3/arena-sand-24x12-v1.png'
import hypogeumGratingTile from '../design/assets/colosseum-v3/hypogeum-grating-24x12-v1.png'
import podiumMarbleTile from '../design/assets/colosseum-v3/podium-marble-24x12-v1.png'
import travertineArcadeTile from '../design/assets/colosseum-v3/travertine-arcade-24x12-v1.png'
import type { ForumZonePresentation } from '../model/forum'
import type { TilePoint } from '../model/station'
import type { ForumIsoScene } from './forum-iso-scene'
import { type IsoMetrics, isoTileCenter } from './iso'
import { propSpriteUrl } from './sprites'

const FLOOR_TILES = {
  sand: arenaSandTile,
  marble: podiumMarbleTile,
  grating: hypogeumGratingTile,
  travertine: travertineArcadeTile
} as const

export function colosseumFloorMaterial(roomName: string): keyof typeof FLOOR_TILES {
  if (roomName === 'Harena' || roomName.startsWith('harena-')) {return 'sand'}
  if (roomName === 'Podium' || roomName === 'Pulvinar') {return 'marble'}
  if (roomName === 'Hypogeum') {return 'grating'}

  return 'travertine'
}

/**
 * The isometric stage. Owns every pixel of the Forum's world surface and
 * nothing else: no stores, no movement rules, no bridge state. It takes a
 * finished scene and paints it.
 *
 * Floors tile with the real 24x12 travertine diamond. Because iso diamonds sit
 * on a checkerboard lattice, a plain 24x12 pattern cell would miss half of
 * them, so the cell carries the centre tile plus its four diagonal neighbours
 * and lets the pattern clip them.
 */
export function ForumIsoStage({
  scene,
  metrics,
  presentationByZone,
  route,
  destination,
  spawn,
  showLocalPreview,
  localUnit,
  label,
  onPointerDown,
  onKeyDown,
  children
}: {
  scene: ForumIsoScene
  metrics: IsoMetrics
  presentationByZone: Record<string, ForumZonePresentation>
  route: TilePoint[]
  destination: TilePoint | null
  spawn: TilePoint
  showLocalPreview: boolean
  localUnit: TilePoint
  label: string
  onPointerDown?: (event: PointerEvent<SVGSVGElement>) => void
  onKeyDown?: (event: KeyboardEvent<SVGSVGElement>) => void
  children?: ReactNode
}) {
  const routePoints = route
    .map(point => isoTileCenter(metrics, point))
    .map(point => `${point.x},${point.y}`)
    .join(' ')
  const destinationAt = destination ? isoTileCenter(metrics, destination) : null
  const spawnAt = isoTileCenter(metrics, spawn)
  const unitAt = isoTileCenter(metrics, localUnit)

  const wallFill = (zoneId: string, face: string) => {
    const palette = presentationByZone[zoneId]?.wallPalette

    if (!palette) {return '#8a7859'}

    // Fixed north-west key light: upper-left faces brighten, camera-facing darken.
    if (face === 'nw') {return palette[1] ?? palette[0] ?? '#8a7859'}
    if (face === 'ne') {return palette[0] ?? '#8a7859'}

    return palette[2] ?? palette[0] ?? '#5a4e3c'
  }

  return (
    <svg
      aria-label={label}
      className="spqr-game-level-map"
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      preserveAspectRatio="xMidYMid meet"
      role="application"
      tabIndex={0}
      viewBox={scene.viewBox}
    >
      <defs>
        {Object.entries(FLOOR_TILES).map(([material, tile]) => (
          <pattern
            height={metrics.tileHeight}
            id={`spqr-colosseum-${material}-floor`}
            key={material}
            patternUnits="userSpaceOnUse"
            width={metrics.tileWidth}
          >
            {[
              [0, 0],
              [-metrics.halfWidth, -metrics.halfHeight],
              [metrics.halfWidth, -metrics.halfHeight],
              [-metrics.halfWidth, metrics.halfHeight],
              [metrics.halfWidth, metrics.halfHeight]
            ].map(([dx, dy]) => (
              <image
                height={metrics.tileHeight}
                href={tile}
                key={`floor:${material}:${dx}:${dy}`}
                preserveAspectRatio="none"
                width={metrics.tileWidth}
                x={dx}
                y={dy}
              />
            ))}
          </pattern>
        ))}
        <filter height="180%" id="spqr-forum-marker-glow" width="180%" x="-40%" y="-40%">
          <feGaussianBlur result="blur" stdDeviation="1.2" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>

      <rect fill="#171817" height={scene.height} width={scene.width} x={scene.minX} y={scene.minY} />

      {scene.floors.map(floor => (
        <g key={`floor:${floor.zoneId}:${floor.path.slice(0, 24)}`}>
          <path d={floor.path} fill={floor.fill} stroke={floor.stroke} strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <path d={floor.path} fill={`url(#spqr-colosseum-${colosseumFloorMaterial(presentationByZone[floor.zoneId]?.name ?? '')}-floor)`} opacity={0.5} pointerEvents="none" />
        </g>
      ))}

      {scene.walls.map(wall => {
        const [from, to] = wall.base
        const points = [
          `${from.x},${from.y}`,
          `${to.x},${to.y}`,
          `${to.x},${to.y - wall.risePx}`,
          `${from.x},${from.y - wall.risePx}`
        ].join(' ')

        return (
          <polygon
            fill={wallFill(wall.zoneId, wall.face)}
            fillOpacity={wall.kind === 'back' ? 0.96 : 0.82}
            key={`wall:${wall.zoneId}:${wall.face}:${from.x},${from.y}`}
            pointerEvents="none"
            points={points}
            stroke="#2b241c"
            strokeOpacity={0.55}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        )
      })}

      {scene.seams.map(seam => (
        <line
          key={`seam:${seam.key}`}
          pointerEvents="none"
          stroke="#efd08a"
          strokeOpacity={0.85}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          x1={seam.from.x}
          x2={seam.to.x}
          y1={seam.from.y}
          y2={seam.to.y}
        />
      ))}

      {scene.props.map(prop => {
        const url = prop.spriteFile ? propSpriteUrl(prop.spriteFile) : null
        const clipId = `spqr-prop-clip-${prop.id}-${prop.slice}`

        // Sprite art, clipped to this column so depth stays per-strip.
        if (url) {
          return (
            <g aria-label={prop.title ?? `${prop.type} prop`} key={`prop:${prop.id}:${prop.slice}`} pointerEvents="visiblePainted">
              {prop.title && <title>{prop.title}</title>}
              <clipPath id={clipId}><path d={prop.clip} /></clipPath>
              <image
                clipPath={`url(#${clipId})`}
                height={prop.spriteHeight}
                href={url}
                preserveAspectRatio="none"
                width={prop.spriteWidth}
                x={prop.propAnchor.x - prop.spriteAnchorX}
                y={prop.propAnchor.y - prop.spriteAnchorY}
              />
              {prop.display && prop.slice === 0 && <text fill="#35271c" fontFamily="serif" fontSize={8} fontWeight="bold" textAnchor="middle" x={prop.propAnchor.x} y={prop.propAnchor.y - 42}>{prop.display}</text>}
            </g>
          )
        }

        // Placeholder block: art for this type has not landed yet.
        return (
          <g aria-label={prop.title ?? `${prop.type} prop`} key={`prop:${prop.id}:${prop.slice}`} pointerEvents="none">
            {prop.title && <title>{prop.title}</title>}
            <path d={prop.path} fill="#241d16" fillOpacity={0.45} />
            <path
              d={prop.path}
              fill={prop.blocksMovement ? '#6b4430' : '#7f755c'}
              stroke="#f0c86e"
              strokeOpacity={0.7}
              strokeWidth={1}
              transform={`translate(0 ${-prop.risePx})`}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        )
      })}

      {destinationAt && (
        <circle cx={destinationAt.x} cy={destinationAt.y} fill="none" r={7} stroke="#f0c86e" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      )}

      {route.length > 1 && (
        <polyline
          fill="none"
          points={routePoints}
          stroke="#f0c86e"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity={0.8}
          strokeWidth={3}
          vectorEffect="non-scaling-stroke"
        />
      )}

      {showLocalPreview && <>
        <circle cx={spawnAt.x} cy={spawnAt.y} fill="#8d302e" r={6} stroke="#f3db9b" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        <circle cx={spawnAt.x} cy={spawnAt.y} fill="#f3db9b" r={2} />
        <circle cx={unitAt.x} cy={unitAt.y} fill="#f4c451" filter="url(#spqr-forum-marker-glow)" r={5} stroke="#fff5d9" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </>}

      {children}

      {scene.labels.map(label_ => (
        <text
          dominantBaseline="middle"
          fill="#fff0d0"
          fontFamily="ui-monospace, monospace"
          fontSize={11}
          key={`label:${label_.zoneId}`}
          paintOrder="stroke"
          pointerEvents="none"
          stroke="#342820"
          strokeWidth={3}
          textAnchor="middle"
          x={label_.at.x}
          y={label_.at.y}
        >
          {label_.name.toUpperCase()}
        </text>
      ))}
    </svg>
  )
}
