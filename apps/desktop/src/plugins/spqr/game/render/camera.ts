/**
 * The Colosseum camera: which part of the scene the stage shows.
 *
 * The stage draws the whole scene in its own coordinates and lets the SVG
 * viewBox choose the window onto it, so zooming and panning never touch the
 * scene, and clicks keep mapping to tiles through the SVG's screen matrix.
 * Everything here is pure; the stage owns the state.
 */

export interface CameraBox {
  x: number
  y: number
  width: number
  height: number
}

/** Closest zoom: the window is this fraction of the whole scene. */
export const MAX_ZOOM = 6
/** One wheel notch or button press. */
export const ZOOM_STEP = 1.25

export function parseViewBox(viewBox: string): CameraBox {
  const [x = 0, y = 0, width = 1, height = 1] = viewBox.trim().split(/[\s,]+/).map(Number)

  return { x, y, width, height }
}

export function formatViewBox(box: CameraBox): string {
  return `${round(box.x)} ${round(box.y)} ${round(box.width)} ${round(box.height)}`
}

/** How far in the camera is, 1 = the whole scene. */
export function cameraZoom(scene: CameraBox, camera: CameraBox): number {
  return scene.width / camera.width
}

/**
 * Keeps the window inside the scene. At the widest zoom the window is the
 * scene itself; closer in, it may slide but never show empty space past an edge.
 */
export function clampCamera(scene: CameraBox, camera: CameraBox): CameraBox {
  const width = Math.min(scene.width, Math.max(scene.width / MAX_ZOOM, camera.width))
  const height = width * (scene.height / scene.width)
  const x = Math.min(scene.x + scene.width - width, Math.max(scene.x, camera.x))
  const y = Math.min(scene.y + scene.height - height, Math.max(scene.y, camera.y))

  return { x, y, width, height }
}

/**
 * Zooms by `factor` (above 1 = closer) keeping `focus`, a scene point, under
 * the same spot on screen, the way map apps zoom towards the cursor.
 */
export function zoomCamera(scene: CameraBox, camera: CameraBox, factor: number, focus?: { x: number; y: number }): CameraBox {
  const at = focus ?? { x: camera.x + camera.width / 2, y: camera.y + camera.height / 2 }
  const width = camera.width / factor
  const height = camera.height / factor
  const fx = (at.x - camera.x) / camera.width
  const fy = (at.y - camera.y) / camera.height

  return clampCamera(scene, { x: at.x - fx * width, y: at.y - fy * height, width, height })
}

/** Moves the window by a distance in scene units. */
export function panCamera(scene: CameraBox, camera: CameraBox, dx: number, dy: number): CameraBox {
  return clampCamera(scene, { ...camera, x: camera.x + dx, y: camera.y + dy })
}

/** Centres the window on a scene point without changing the zoom. */
export function centreCamera(scene: CameraBox, camera: CameraBox, at: { x: number; y: number }): CameraBox {
  return clampCamera(scene, { ...camera, x: at.x - camera.width / 2, y: at.y - camera.height / 2 })
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * The box around what is actually drawn, plus a margin. The scene's own box
 * covers the whole tile grid, most of which the amphitheatre leaves empty, so
 * fitting to it shows the arena small in a field of black.
 */
export function contentBox(points: Array<{ x: number; y: number }>, margin: number, fallback: CameraBox): CameraBox {
  if (!points.length) {return fallback}

  const xs = points.map(point => point.x)
  const ys = points.map(point => point.y)
  const minX = Math.min(...xs) - margin
  const minY = Math.min(...ys) - margin
  const width = Math.max(...xs) + margin - minX
  const height = Math.max(...ys) + margin - minY

  return width > 0 && height > 0 ? { x: minX, y: minY, width, height } : fallback
}

/** Every x,y pair in an SVG path made of absolute M/L commands. */
export function pathPoints(d: string): Array<{ x: number; y: number }> {
  const numbers = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []
  const points: Array<{ x: number; y: number }> = []

  for (let i = 0; i + 1 < numbers.length; i += 2) {points.push({ x: numbers[i]!, y: numbers[i + 1]! })}

  return points
}
