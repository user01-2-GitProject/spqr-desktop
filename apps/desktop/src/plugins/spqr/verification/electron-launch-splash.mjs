import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { _electron, expect } from '@playwright/test'

const here = path.dirname(fileURLToPath(import.meta.url))
const desktop = path.resolve(here, '../../../..')
const output = path.resolve(desktop, '../../output/playwright')
const require = createRequire(path.join(desktop, 'package.json'))
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-splash-electron-'))
const home = path.join(sandbox, 'home')
const userData = path.join(sandbox, 'user-data')
const spqrHome = path.join(sandbox, 'spqr-runtime')

for (const dir of [home, userData, spqrHome, output]) fs.mkdirSync(dir, { recursive: true })

const env = Object.fromEntries(
  ['PATH', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'LANG', 'LC_ALL']
    .filter(key => process.env[key])
    .map(key => [key, process.env[key]])
)
Object.assign(env, {
  HOME: home,
  HERMES_HOME: path.join(home, '.hermes'),
  HERMES_DESKTOP_APP_NAME: `SPQR-splash-test-${process.pid}`,
  HERMES_DESKTOP_IGNORE_EXISTING: '1',
  HERMES_DESKTOP_SKIP_PROTOCOL_REGISTRATION: '1',
  HERMES_DESKTOP_SKIP_QUIT_CONFIRM: '1',
  HERMES_DESKTOP_USER_DATA_DIR: userData,
  SPQR_DESKTOP: '1',
  SPQR_HOME: spqrHome
})

const splash = '[data-spqr-launch-splash]'
const panes = '[data-floating-pane]'
const evidence = { sandbox, events: [] }
let app
let page

const videoState = () => page.evaluate(() => {
  const video = document.querySelector('[data-spqr-launch-splash] video')
  const quality = video?.getVideoPlaybackQuality?.()

  return video ? {
    canPlayH264: video.canPlayType('video/mp4; codecs="avc1.64001f"'),
    currentTime: video.currentTime,
    duration: video.duration,
    error: video.error?.message ?? null,
    muted: video.muted,
    paused: video.paused,
    readyState: video.readyState,
    totalVideoFrames: quality?.totalVideoFrames ?? null,
    videoHeight: video.videoHeight,
    videoWidth: video.videoWidth
  } : null
})

try {
  app = await _electron.launch({
    executablePath: require('electron'),
    args: [desktop, '--ozone-platform=wayland', '--disable-gpu', '--no-sandbox'],
    cwd: desktop,
    env
  })
  page = await app.firstWindow({ timeout: 30_000 })
  await page.locator(splash).waitFor({ state: 'attached', timeout: 15_000 })

  const first = {
    nativeVisible: await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false),
    phase: await page.locator(splash).getAttribute('data-phase'),
    paneCount: await page.locator(panes).count(),
    video: await videoState(),
    wordOpacity: await page.locator('[data-spqr-launch-wordmark]').evaluate(node => getComputedStyle(node).opacity)
  }
  evidence.events.push({ name: 'first-renderer-observation', ...first })
  assert.equal(first.phase, 'in')
  assert.equal(first.paneCount, 0)
  if (!first.nativeVisible) {
    assert.equal(first.video?.currentTime, 0)
    assert.equal(first.video?.paused, true)
    assert.equal(Number(first.wordOpacity), 0)
  }

  await expect.poll(
    () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false),
    { timeout: 10_000 }
  ).toBe(true)
  const visiblePhase = await page.locator(splash).getAttribute('data-phase')
  evidence.events.push({ name: 'native-visible', phase: visiblePhase })
  assert.equal(visiblePhase, 'in', 'native window must reveal before splash timing can finish')

  await expect.poll(async () => Number(await page.locator('[data-spqr-launch-wordmark]').evaluate(node => getComputedStyle(node).opacity)))
    .toBeGreaterThan(0.9)
  const videoBefore = await videoState()
  await page.waitForTimeout(350)
  const videoAfter = await videoState()
  evidence.events.push({ name: 'visible-splash', paneCount: await page.locator(panes).count(), videoBefore, videoAfter })

  assert.equal(await page.locator(panes).count(), 0)
  assert.ok(videoBefore)
  assert.ok(videoAfter)
  assert.notEqual(videoBefore.canPlayH264, '')
  assert.equal(videoBefore.muted, true)
  assert.equal(videoBefore.paused, false)
  assert.equal(videoBefore.error, null)
  assert.ok(videoBefore.readyState >= 2)
  assert.equal(videoBefore.videoWidth, 1280)
  assert.equal(videoBefore.videoHeight, 720)
  assert.ok(videoAfter.currentTime > videoBefore.currentTime + 0.1)
  assert.ok(videoAfter.totalVideoFrames === null || videoAfter.totalVideoFrames > 0)
  await page.screenshot({ path: path.join(output, 'spqr-launch-splash-visible.png') })

  await page.locator(`${splash}[data-phase="field-out"]`).waitFor({ state: 'attached', timeout: 10_000 })
  const fieldOutPanes = await page.locator(panes).count()
  evidence.events.push({ name: 'field-out', paneCount: fieldOutPanes })
  assert.equal(fieldOutPanes, 0)
  await page.screenshot({ path: path.join(output, 'spqr-launch-splash-field-out.png') })

  await page.locator(splash).waitFor({ state: 'detached', timeout: 10_000 })
  await expect.poll(() => page.locator(panes).count(), { timeout: 15_000 }).toBeGreaterThan(0)
  const paneIds = await page.locator(panes).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-floating-pane')))
  evidence.events.push({ name: 'normal-panes', paneCount: paneIds.length, paneIds })
  await page.screenshot({ path: path.join(output, 'spqr-launch-splash-after.png') })

  evidence.appName = await app.evaluate(({ app }) => app.getName())
  evidence.windowTitle = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getTitle() ?? null)
  assert.equal(evidence.appName, 'SPQR')
  assert.equal(evidence.windowTitle, 'SPQR')
  fs.writeFileSync(path.join(output, 'spqr-launch-splash-live.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  console.log(JSON.stringify(evidence, null, 2))
} catch (error) {
  evidence.error = error instanceof Error ? error.stack : String(error)
  fs.writeFileSync(path.join(output, 'spqr-launch-splash-live.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  if (page) await page.screenshot({ path: path.join(output, 'spqr-launch-splash-failure.png') }).catch(() => {})
  throw error
} finally {
  if (app) await app.close().catch(() => {})
  fs.rmSync(sandbox, { recursive: true, force: true })
}
