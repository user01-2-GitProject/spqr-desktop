import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'

import arenaSandTile from '../design/assets/colosseum-v3/arena-sand-24x12-v1.png'
import hypogeumGratingTile from '../design/assets/colosseum-v3/hypogeum-grating-24x12-v1.png'
import podiumMarbleTile from '../design/assets/colosseum-v3/podium-marble-24x12-v1.png'
import travertineArcadeTile from '../design/assets/colosseum-v3/travertine-arcade-24x12-v1.png'
import type { ForumZonePresentation } from '../model/forum'
import type { TilePoint } from '../model/station'
import { type CameraBox, cameraZoom, clampCamera, contentBox, formatViewBox, panCamera, parseViewBox, pathPoints, ZOOM_STEP, zoomCamera } from './camera'
import type { ForumIsoScene } from './forum-iso-scene'
import { type IsoMetrics, isoTileCenter } from './iso'
import { propSpriteUrl } from './sprites'

const FLOOR_TILES = {
  sand: arenaSandTile,
  marble: podiumMarbleTile,
  grating: hypogeumGratingTile,
  travertine: travertineArcadeTile
} as const

export type ColosseumArchitecture = {
  center: { x: number; y: number }
  arena: { rx: number; ry: number }
  cavea: { rx: number; ry: number }
  arcadePoints: Array<{ x: number; y: number }>
  mastPoints: Array<{ x: number; y: number }>
  bounds: Array<{ x: number; y: number }>
}

/** Presentation-only shell around the real Harena; navigation geometry stays untouched. */
export function colosseumArchitecture(
  scene: ForumIsoScene,
  presentationByZone: Record<string, ForumZonePresentation>
): ColosseumArchitecture | null {
  const harena = scene.floors.find(floor => presentationByZone[floor.zoneId]?.name === 'Harena')
  const points = harena ? pathPoints(harena.path) : []

  if (!points.length) {return null}

  const xs = points.map(point => point.x)
  const ys = points.map(point => point.y)
  const center = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2
  }
  const arena = {
    rx: (Math.max(...xs) - Math.min(...xs)) * 0.46,
    ry: (Math.max(...ys) - Math.min(...ys)) * 0.42
  }
  const cavea = { rx: arena.rx + 150, ry: arena.ry + 84 }
  const ellipsePoint = (fraction: number) => ({
    x: center.x + cavea.rx * fraction,
    y: center.y - cavea.ry * Math.sqrt(1 - fraction * fraction)
  })

  return {
    center,
    arena,
    cavea,
    arcadePoints: [-0.82, -0.62, -0.41, -0.2, 0, 0.2, 0.41, 0.62, 0.82].map(ellipsePoint),
    mastPoints: [-0.72, -0.36, 0, 0.36, 0.72].map(ellipsePoint),
    // Gates reach 18px (+ stroke) past the cavea on each side; mast tops rise 27px above it.
    bounds: [
      { x: center.x - cavea.rx - 20, y: center.y },
      { x: center.x + cavea.rx + 20, y: center.y },
      { x: center.x, y: center.y - cavea.ry - 30 },
      { x: center.x, y: center.y + cavea.ry }
    ]
  }
}

function ellipsePath(center: { x: number; y: number }, rx: number, ry: number): string {
  return `M ${center.x - rx},${center.y} A ${rx},${ry} 0 1 0 ${center.x + rx},${center.y} A ${rx},${ry} 0 1 0 ${center.x - rx},${center.y} Z`
}

export function colosseumFloorMaterial(roomName: string): keyof typeof FLOOR_TILES {
  if (roomName === 'Harena' || roomName.startsWith('harena-')) {return 'sand'}
  if (roomName === 'Podium' || roomName === 'Pulvinar') {return 'marble'}
  if (roomName === 'Hypogeum') {return 'grating'}

  return 'travertine'
}

/** Scene units of floor shown around the amphitheatre at the widest zoom. */
const CONTENT_MARGIN = 24

/** Pointer travel, in screen pixels, that turns a press into a pan instead of a tap. */
const PAN_THRESHOLD_PX = 4

/** Scene units per screen pixel for an SVG drawn with preserveAspectRatio "meet". */
function sceneUnitsPerPixel(svg: SVGSVGElement, camera: CameraBox): number {
  const rect = svg.getBoundingClientRect()

  if (!rect.width || !rect.height) {return 0}

  return Math.max(camera.width / rect.width, camera.height / rect.height)
}

/** The scene point under a client position, through the SVG's own screen matrix. */
function scenePointAt(svg: SVGSVGElement, clientX: number, clientY: number): { x: number; y: number } | undefined {
  const matrix = svg.getScreenCTM()

  if (!matrix) {return undefined}

  const point = svg.createSVGPoint()
  point.x = clientX
  point.y = clientY
  const local = point.matrixTransform(matrix.inverse())

  return { x: local.x, y: local.y }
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
 *
 * The camera (wheel or +/- to zoom towards the cursor, drag to pan, 0 or Fit
 * to see everything) only moves the viewBox. A press that does not travel is a
 * tap and goes to `onTap`, so dragging the map never sends a unit walking.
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
  onTap,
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
  onTap?: (event: PointerEvent<SVGSVGElement>) => void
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
  const architecture = useMemo(() => colosseumArchitecture(scene, presentationByZone), [presentationByZone, scene])

  // The camera's whole world is what is drawn: floors and the tops of walls.
  const sceneBox = useMemo(() => contentBox([
    ...scene.floors.flatMap(floor => pathPoints(floor.path)),
    ...scene.walls.flatMap(wall => wall.base.flatMap(point => [point, { x: point.x, y: point.y - wall.risePx }])),
    ...(architecture?.bounds ?? [])
  ], CONTENT_MARGIN, parseViewBox(scene.viewBox)), [architecture, scene])
  const [view, setView] = useState<CameraBox | null>(null)
  const camera = view ? clampCamera(sceneBox, view) : sceneBox
  const zoom = cameraZoom(sceneBox, camera)
  const svgRef = useRef<SVGSVGElement>(null)
  const press = useRef<{ pointerId: number; x: number; y: number; camera: CameraBox; panning: boolean } | null>(null)
  const cameraRef = useRef(camera)
  cameraRef.current = camera

  const zoomBy = (factor: number, focus?: { x: number; y: number }) => {
    const next = zoomCamera(sceneBox, cameraRef.current, factor, focus)
    setView(cameraZoom(sceneBox, next) <= 1.001 ? null : next)
  }

  const zoomByRef = useRef(zoomBy)
  zoomByRef.current = zoomBy

  // React's wheel listener is passive, so it cannot stop the pane scrolling.
  useEffect(() => {
    const svg = svgRef.current

    if (!svg) {return}

    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      zoomByRef.current(event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, scenePointAt(svg, event.clientX, event.clientY))
    }

    svg.addEventListener('wheel', onWheel, { passive: false })

    return () => svg.removeEventListener('wheel', onWheel)
  }, [])

  const handlePointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 && event.button !== 1) {return}
    event.currentTarget.focus()
    press.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, camera, panning: false }
  }

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const start = press.current

    if (!start || start.pointerId !== event.pointerId) {return}

    const dx = event.clientX - start.x
    const dy = event.clientY - start.y

    if (!start.panning) {
      if (Math.hypot(dx, dy) < PAN_THRESHOLD_PX) {return}
      start.panning = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }

    // Panning at the widest zoom has nowhere to go; the clamp keeps it still.
    const perPixel = sceneUnitsPerPixel(event.currentTarget, start.camera)
    setView(panCamera(sceneBox, start.camera, -dx * perPixel, -dy * perPixel))
  }

  const handlePointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const start = press.current
    press.current = null

    if (!start || start.pointerId !== event.pointerId) {return}
    if (start.panning) {
      event.currentTarget.releasePointerCapture(event.pointerId)

      return
    }
    if (event.button === 0) {onTap?.(event)}
  }

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        zoomBy(ZOOM_STEP)

        return
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault()
        zoomBy(1 / ZOOM_STEP)

        return
      }
      if (event.key === '0') {
        event.preventDefault()
        setView(null)

        return
      }
    }
    onKeyDown?.(event)
  }

  const wallFill = (zoneId: string, face: string) => {
    const palette = presentationByZone[zoneId]?.wallPalette

    if (!palette) {return '#8a7859'}

    // Fixed north-west key light: upper-left faces brighten, camera-facing darken.
    if (face === 'nw') {return palette[1] ?? palette[0] ?? '#8a7859'}
    if (face === 'ne') {return palette[0] ?? '#8a7859'}

    return palette[2] ?? palette[0] ?? '#5a4e3c'
  }

  return (
    <div className="spqr-game-level-stage">
    <svg
      aria-label={label}
      className="spqr-game-level-map"
      data-zoom={zoom.toFixed(2)}
      onKeyDown={handleKeyDown}
      onPointerCancel={() => {press.current = null}}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      preserveAspectRatio="xMidYMid meet"
      ref={svgRef}
      role="application"
      tabIndex={0}
      viewBox={formatViewBox(camera)}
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

      <rect fill="#171817" height={sceneBox.height} width={sceneBox.width} x={sceneBox.x} y={sceneBox.y} />

      {scene.floors.map(floor => (
        <g key={`floor:${floor.zoneId}:${floor.path.slice(0, 24)}`}>
          <path d={floor.path} fill={floor.fill} stroke={floor.stroke} strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <path d={floor.path} fill={`url(#spqr-colosseum-${colosseumFloorMaterial(presentationByZone[floor.zoneId]?.name ?? '')}-floor)`} opacity={0.5} pointerEvents="none" />
        </g>
      ))}

      {architecture && <g aria-label="Colosseum cavea and arena architecture" pointerEvents="none">
        <title>Stepped cavea, travertine arcades, major-axis gates, and velarium rigging</title>
        <path
          d={`${ellipsePath(architecture.center, architecture.cavea.rx, architecture.cavea.ry)} ${ellipsePath(architecture.center, architecture.arena.rx + 16, architecture.arena.ry + 10)}`}
          fill="#8f795d"
          fillOpacity={0.9}
          fillRule="evenodd"
          stroke="#d7bd93"
          strokeWidth={3}
        />
        {[0.28, 0.5, 0.72].map(step => (
          <ellipse
            cx={architecture.center.x}
            cy={architecture.center.y}
            fill="none"
            key={`cavea:${step}`}
            rx={architecture.arena.rx + 16 + (architecture.cavea.rx - architecture.arena.rx - 16) * step}
            ry={architecture.arena.ry + 10 + (architecture.cavea.ry - architecture.arena.ry - 10) * step}
            stroke={step === 0.5 ? '#d7c8aa' : '#59493a'}
            strokeOpacity={0.9}
            strokeWidth={5}
          />
        ))}
        <ellipse
          cx={architecture.center.x}
          cy={architecture.center.y}
          fill="url(#spqr-colosseum-sand-floor)"
          fillOpacity={0.78}
          rx={architecture.arena.rx}
          ry={architecture.arena.ry}
          stroke="#e3c48d"
          strokeWidth={4}
        />
        {architecture.arcadePoints.map((point, index) => (
          <path
            d={`M ${point.x - 8},${point.y + 7} L ${point.x - 8},${point.y - 2} Q ${point.x},${point.y - 13} ${point.x + 8},${point.y - 2} L ${point.x + 8},${point.y + 7}`}
            fill="#241f1c"
            key={`arcade:${index}`}
            stroke="#d7bd93"
            strokeWidth={3}
          />
        ))}
        {architecture.mastPoints.map((point, index) => (
          <g key={`velarium:${index}`}>
            <line stroke="#c19758" strokeWidth={3} x1={point.x} x2={point.x} y1={point.y - 27} y2={point.y + 4} />
            <line stroke="#d7bd93" strokeOpacity={0.7} strokeWidth={1.5} x1={point.x} x2={architecture.center.x} y1={point.y - 25} y2={architecture.center.y - architecture.arena.ry * 0.55} />
          </g>
        ))}
        {[-1, 1].map(side => {
          const x = architecture.center.x + side * architecture.cavea.rx
          const label = side < 0 ? 'PORTA TRIUMPHALIS' : 'PORTA LIBITINENSIS'

          return <g key={label}>
            <path d={`M ${x - 18},${architecture.center.y + 10} L ${x - 18},${architecture.center.y - 8} Q ${x},${architecture.center.y - 28} ${x + 18},${architecture.center.y - 8} L ${x + 18},${architecture.center.y + 10}`} fill="#241f1c" stroke="#d7bd93" strokeWidth={4} />
            <text fill="#f0e4ca" fontFamily="serif" fontSize={8} paintOrder="stroke" stroke="#241f1c" strokeWidth={2} textAnchor="middle" x={x} y={architecture.center.y + 24}>{label}</text>
          </g>
        })}
      </g>}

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
          strokeOpacity={architecture ? 0.28 : 0.85}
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
    <div aria-label="Colosseum zoom" className="spqr-game-zoom" role="group">
      <button aria-label="Zoom in" onClick={() => zoomBy(ZOOM_STEP)} title="Zoom in (+ or mouse wheel)" type="button">+</button>
      <button aria-label="Zoom out" disabled={zoom <= 1.001} onClick={() => zoomBy(1 / ZOOM_STEP)} title="Zoom out (-)" type="button">−</button>
      <button aria-label="Fit the whole Colosseum" disabled={zoom <= 1.001} onClick={() => setView(null)} title="Fit (0)" type="button">Fit</button>
      <span aria-live="polite" data-spqr-arabic="">{Math.round(zoom * 100)}%</span>
    </div>
    </div>
  )
}
