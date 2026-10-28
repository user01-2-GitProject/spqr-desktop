import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, test, vi } from 'vitest'

import { platformDefaultHermesHome, resolveDesktopHermesHome, resolveDesktopUserData } from './data-paths'
import { controlSocketPath } from './ssh-connection'

afterEach((): void => {
  vi.unstubAllEnvs()
})

test.skipIf(process.platform === 'win32')('local SSH sockets use the suffixed default root', (): void => {
  vi.stubEnv('HERMES_DATA_DIR_SUFFIX', 'magic-test')
  const socket: string = controlSocketPath('user', 'host', 22)

  assert.equal(path.dirname(socket), path.join(platformDefaultHermesHome(os.homedir()), 'desktop-ssh'))
})

test('default data roots append the suffix literally on each platform', (): void => {
  for (const platform of ['linux', 'darwin', 'win32'] as const) {
    const paths: typeof path = platform === 'win32' ? path.win32 : path.posix
    const home: string = platform === 'win32' ? 'C:\\Users\\test' : '/home/test'
    const local: string = paths.join(home, 'AppData', 'Local')
    const userData: string = paths.join(home, 'app-data', 'Hermes')
    const base: string = platform === 'win32' ? paths.join(local, 'hermes') : paths.join(home, '.hermes')

    for (const suffix of ['', '-asdfasdf', 'magic-test', ' spaced ']) {
      const env: NodeJS.ProcessEnv = { LOCALAPPDATA: local, HERMES_DATA_DIR_SUFFIX: suffix }

      assert.equal(platformDefaultHermesHome(home, env, platform), base + suffix)
      assert.equal(resolveDesktopUserData(userData, env), userData + suffix)
      assert.equal(
        resolveDesktopHermesHome({ home, env, platform, directoryExists: (): boolean => false }),
        base + suffix
      )
    }
  }
})

test('explicit homes and userData retain precedence, and suffixed Windows homes never use legacy state', (): void => {
  const home: string = '/home/test'

  const env: NodeJS.ProcessEnv = {
    HERMES_DATA_DIR_SUFFIX: 'magic-test',
    HERMES_HOME: '/explicit/home',
    HERMES_DESKTOP_USER_DATA_DIR: '/explicit/electron'
  }

  assert.equal(resolveDesktopUserData('/default/electron', env), path.resolve(env.HERMES_DESKTOP_USER_DATA_DIR!))
  assert.equal(resolveDesktopHermesHome({ home, env, platform: 'linux' }), env.HERMES_HOME)
  delete env.HERMES_HOME
  assert.equal(resolveDesktopHermesHome({ home, env, platform: 'linux' }), '/explicit/electron/hermes-home')

  const windowsHome: string = 'C:\\Users\\test'
  const windowsEnv: NodeJS.ProcessEnv = { HERMES_DATA_DIR_SUFFIX: 'magic-test' }
  const expected: string = path.win32.join(windowsHome, 'AppData', 'Local', 'hermesmagic-test')

  assert.equal(
    resolveDesktopHermesHome({
      home: windowsHome,
      env: windowsEnv,
      platform: 'win32',
      directoryExists: (): boolean => true
    }),
    expected
  )
  assert.equal(
    resolveDesktopHermesHome({
      home: windowsHome,
      env: windowsEnv,
      platform: 'win32',
      readWindowsHome: (): string => 'C:\\custom'
    }),
    'C:\\custom'
  )
})

test('SPQR resolves a private runtime home and ignores the upstream home override', (): void => {
  const env: NodeJS.ProcessEnv = { HERMES_HOME: '/home/test/.hermes' }
  assert.equal(resolveDesktopHermesHome({ home: '/home/test', env, platform: 'linux', product: 'spqr' }), '/home/test/.spqr')
  assert.equal(
    resolveDesktopHermesHome({ home: '/home/test', env: { ...env, SPQR_HOME: '/custom/spqr' }, platform: 'linux', product: 'spqr' }),
    '/custom/spqr'
  )
  assert.equal(
    resolveDesktopHermesHome({ home: 'C:\\Users\\test', env: { LOCALAPPDATA: 'C:\\Users\\test\\AppData\\Local' }, platform: 'win32', product: 'spqr' }),
    'C:\\Users\\test\\AppData\\Local\\spqr'
  )
  assert.equal(
    resolveDesktopHermesHome({ home: '/home/test', env: { HERMES_DESKTOP_USER_DATA_DIR: '/tmp/spqr-rehearsal' }, product: 'spqr' }),
    '/tmp/spqr-rehearsal/spqr-home'
  )
  assert.throws(
    () => resolveDesktopHermesHome({ home: '/home/test', env: { ...env, SPQR_HOME: '/home/test/.hermes/spqr' }, product: 'spqr' }),
    /must not overlap Noodles runtime home/
  )
  assert.throws(
    () => resolveDesktopHermesHome({ home: '/home/test', env: { SPQR_HOME: '/home/test/.hermes' }, product: 'spqr' }),
    /must not overlap Noodles runtime home/
  )
  assert.throws(
    () => resolveDesktopHermesHome({
      home: 'C:\\Users\\test',
      env: { SPQR_HOME: 'C:\\custom-noodles\\nested' },
      platform: 'win32',
      readWindowsHome: (): string => 'C:\\custom-noodles',
      product: 'spqr'
    }),
    /must not overlap Noodles runtime home/
  )
})

test.skipIf(process.platform === 'win32')('SPQR runtime-home overlap guard resolves symlink aliases', (): void => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'spqr-path-alias-'))
  const noodlesHome = path.join(root, 'noodles')
  const noodlesAlias = path.join(root, 'noodles-alias')
  mkdirSync(noodlesHome)
  symlinkSync(noodlesHome, noodlesAlias, 'dir')

  try {
    assert.throws(
      () => resolveDesktopHermesHome({
        home: root,
        env: { HERMES_HOME: noodlesHome, SPQR_HOME: path.join(noodlesAlias, 'spqr') },
        platform: 'linux',
        product: 'spqr'
      }),
      /must not overlap Noodles runtime home/
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
