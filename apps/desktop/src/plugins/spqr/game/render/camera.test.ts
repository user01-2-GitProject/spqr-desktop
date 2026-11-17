import { describe, expect, it } from 'vitest'

import { cameraZoom, centreCamera, clampCamera, contentBox, formatViewBox, MAX_ZOOM, panCamera, parseViewBox, pathPoints, zoomCamera } from './camera'

const scene = parseViewBox('-200 -50 400 200')

describe('Colosseum camera', () => {
  it('round-trips a viewBox', () => {
    expect(scene).toEqual({ x: -200, y: -50, width: 400, height: 200 })
    expect(formatViewBox(scene)).toBe('-200 -50 400 200')
  })

  it('starts at the whole scene and cannot zoom out past it', () => {
    expect(cameraZoom(scene, scene)).toBe(1)
    expect(zoomCamera(scene, scene, 0.5)).toEqual(scene)
  })

  it('zooms towards the focus point, keeping it on the same spot', () => {
    const focus = { x: -100, y: 0 }
    const before = { fx: (focus.x - scene.x) / scene.width, fy: (focus.y - scene.y) / scene.height }
    const closer = zoomCamera(scene, scene, 2, focus)

    expect(cameraZoom(scene, closer)).toBe(2)
    expect((focus.x - closer.x) / closer.width).toBeCloseTo(before.fx)
    expect((focus.y - closer.y) / closer.height).toBeCloseTo(before.fy)
  })

  it('stops at the closest zoom', () => {
    let camera = scene

    for (let i = 0; i < 40; i += 1) {camera = zoomCamera(scene, camera, 2)}
    expect(cameraZoom(scene, camera)).toBeCloseTo(MAX_ZOOM)
  })

  it('keeps the scene aspect ratio', () => {
    const camera = zoomCamera(scene, scene, 3, { x: 150, y: 120 })

    expect(camera.width / camera.height).toBeCloseTo(scene.width / scene.height)
  })

  it('never pans past an edge', () => {
    const closer = zoomCamera(scene, scene, 2)
    const far = panCamera(scene, closer, 10_000, 10_000)

    expect(far.x + far.width).toBeCloseTo(scene.x + scene.width)
    expect(far.y + far.height).toBeCloseTo(scene.y + scene.height)
    expect(panCamera(scene, closer, -10_000, -10_000)).toMatchObject({ x: scene.x, y: scene.y })
  })

  it('centres on a point inside the limits', () => {
    const closer = zoomCamera(scene, scene, 4)
    const centred = centreCamera(scene, closer, { x: 0, y: 50 })

    expect(centred.x + centred.width / 2).toBeCloseTo(0)
    expect(centred.y + centred.height / 2).toBeCloseTo(50)
    expect(clampCamera(scene, centred)).toEqual(centred)
  })
})

describe('content box', () => {
  it('hugs the drawn points with a margin', () => {
    expect(contentBox([{ x: 0, y: 0 }, { x: 100, y: 40 }], 10, scene)).toEqual({ x: -10, y: -10, width: 120, height: 60 })
  })

  it('falls back to the scene when nothing is drawn', () => {
    expect(contentBox([], 10, scene)).toBe(scene)
  })

  it('reads absolute M/L path points', () => {
    expect(pathPoints('M 0,6 L 12,0 L 24,6 L 12.5,-12 Z')).toEqual([{ x: 0, y: 6 }, { x: 12, y: 0 }, { x: 24, y: 6 }, { x: 12.5, y: -12 }])
  })
})
