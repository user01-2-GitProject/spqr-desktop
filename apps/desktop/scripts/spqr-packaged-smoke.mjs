import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { _electron, expect } from '@playwright/test'

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(desktop, 'package.json'))
const executable = process.env.SPQR_PACKAGED_EXECUTABLE || path.join(desktop, 'release', 'linux-unpacked', 'SPQR')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-packaged-smoke-'))
const home = path.join(root, 'home')
const noodlesHome = path.join(home, '.hermes')
const userData = path.join(root, 'user-data')
const spqrHome = path.join(root, 'spqr-runtime')
fs.mkdirSync(noodlesHome, { recursive: true })
fs.mkdirSync(userData, { recursive: true })
const engineHome = path.join(spqrHome, 'engine')
fs.mkdirSync(engineHome, { recursive: true })
fs.writeFileSync(
  path.join(engineHome, 'sessions.json'),
  JSON.stringify({
    version: 1,
    sessions: [
      {
        stored: '20261027_220000_abcdef',
        cwd: root,
        brain: 'opencode',
        model: 'opencode/deepseek-v4.1-flash-free',
        title: 'Packaged SPQR recovery',
        messages: [
          { role: 'user', content: 'Saved SPQR user message', row: 1, at: Date.now() / 1000 },
          { role: 'assistant', content: 'Saved SPQR assistant message', row: 2, at: Date.now() / 1000 }
        ],
        resume: null,
        started: Date.now() / 1000,
        lastActive: Date.now() / 1000
      }
    ]
  }),
  { mode: 0o600 }
)

const env = Object.fromEntries(
  ['PATH', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'LANG', 'LC_ALL']
    .filter(key => process.env[key])
    .map(key => [key, process.env[key]])
)
Object.assign(env, {
  HOME: home,
  HERMES_HOME: noodlesHome,
  HERMES_DESKTOP_USER_DATA_DIR: userData,
  HERMES_DESKTOP_SKIP_QUIT_CONFIRM: '1',
  HERMES_DESKTOP_SKIP_PROTOCOL_REGISTRATION: '1',
  SPQR_HOME: spqrHome
})

async function launchAndCheck(readyCount) {
  const app = await _electron.launch({
    executablePath: executable,
    args: ['--ozone-platform=wayland', '--disable-gpu', '--no-sandbox'],
    cwd: desktop,
    env
  })
  try {
    const page = await app.firstWindow()
    assert.equal(await app.evaluate(({ app }) => app.getName()), 'SPQR')
    if (readyCount === 1) {
      const setup = page.getByRole('button', { name: 'Skip for now' })
      await setup.waitFor({ timeout: 60000 })
      await setup.click()
    }
    await expect(page.locator('[data-floating-pane="workspace"]').getByRole('textbox', { name: 'Message' })).toBeVisible({ timeout: 30000 })
    if (readyCount === 1) {
      await page.getByRole('button', { name: 'Atrium', exact: true }).click()
    }
    await page.getByRole('heading', { name: 'Atrium', exact: true }).waitFor({ timeout: 30000 })
    await expect(page.locator('[data-slot="spqr_home"]')).toBeVisible()
    const savedSession = page.getByText('Packaged SPQR recovery', { exact: true })
    await expect(savedSession).toBeVisible()
    if (readyCount === 1) {
      await savedSession.evaluate(element => (element.closest('button') || element).click())
      await expect(page.getByText('Saved SPQR assistant message', { exact: true })).toBeVisible()
    }
    const desktopLog = path.join(spqrHome, 'logs', 'desktop.log')
    await expect
      .poll(() => (fs.existsSync(desktopLog) ? fs.readFileSync(desktopLog, 'utf8') : ''), { timeout: 15000 })
      .toContain('SPQR engine is ready')
    const log = fs.readFileSync(desktopLog, 'utf8')
    assert.ok((log.match(/app-owned engine listening on loopback/g) || []).length >= readyCount)
    assert.ok(fs.existsSync(path.join(spqrHome, 'engine')))
    assert.equal(path.relative(home, spqrHome).startsWith('..'), true, 'SPQR runtime stays outside the Noodles home')
    await app.close()
  } catch (error) {
    await app.close().catch(() => {})
    throw error
  }
}

try {
  await launchAndCheck(1)
  await launchAndCheck(2)
  console.log(
    `PASS: packaged SPQR opened Home twice, started its own loopback engine on each launch, and used isolated app/runtime data (${root}).`
  )
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}
