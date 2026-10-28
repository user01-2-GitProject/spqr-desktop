// data-paths.mjs — the pure path-resolution core, shared by the desktop app
// (via data-paths.ts, a typed re-export) and the CI smoke driver (which runs
// under Node's type-stripping and therefore cannot import the app's
// extensionless TypeScript directly). No Electron imports here; only Node built-ins.
//
// data-paths.ts re-exports these names and adds the TypeScript-facing
// `HermesHomeOptions` interface. Keep the two in lockstep: every behavior in
// this file is exercised by data-paths.test.ts through the re-export.

import path from 'node:path'
import { realpathSync } from 'node:fs'

/** @typedef {'hermes' | 'spqr'} DesktopDataProduct */
/** @typedef {{ home: string, env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform, directoryExists?: (path: string) => boolean, readWindowsHome?: () => string | null, product?: DesktopDataProduct }} HermesHomeOptions */

/** A HERMES_HOME rooted inside a `profiles/` directory names the profile's
 * parent (the home), not the profile directory itself. */
function normalizeHermesHomeRoot(hermesHome, pathModule) {
  if (!hermesHome) {
    return hermesHome
  }
  const resolved = pathModule.resolve(String(hermesHome))
  const parent = pathModule.dirname(resolved)
  if (pathModule.basename(parent).toLowerCase() === 'profiles') {
    return pathModule.dirname(parent)
  }
  return resolved
}

function resolveExistingPath(candidate, pathModule) {
  // Tests may exercise Windows path rules on a different host, where Node's
  // filesystem APIs cannot resolve drive-letter paths.
  if (pathModule === path.win32 && process.platform !== 'win32') {return pathModule.resolve(candidate)}

  let current = pathModule.resolve(candidate)
  const missing = []

  while (true) {
    try {
      const real = realpathSync.native(current)
      return pathModule.resolve(real, ...missing.reverse())
    } catch {
      const parent = pathModule.dirname(current)
      if (parent === current) {return pathModule.resolve(candidate)}
      missing.push(pathModule.basename(current))
      current = parent
    }
  }
}

function pathsOverlap(left, right, pathModule) {
  const a = resolveExistingPath(left, pathModule)
  const b = resolveExistingPath(right, pathModule)
  const normalizeCase = value => pathModule === path.win32 ? value.toLowerCase() : value
  const leftPath = normalizeCase(a)
  const rightPath = normalizeCase(b)
  const contains = (parent, child) => child === parent || child.startsWith(parent.endsWith(pathModule.sep) ? parent : `${parent}${pathModule.sep}`)

  return contains(leftPath, rightPath) || contains(rightPath, leftPath)
}

function resolveSpqrHome({ home, env, pathModule, platform, readWindowsHome }) {
  const spqrHome = env.SPQR_HOME
    ? normalizeHermesHomeRoot(env.SPQR_HOME, pathModule)
    : env.HERMES_DESKTOP_USER_DATA_DIR
      ? pathModule.join(pathModule.resolve(env.HERMES_DESKTOP_USER_DATA_DIR), 'spqr-home')
      : platformDefaultHermesHome(home, env, platform, 'spqr')
  const configuredNoodlesHome = env.HERMES_HOME === undefined && platform === 'win32'
    ? readWindowsHome?.()
    : env.HERMES_HOME
  const noodlesHome = configuredNoodlesHome
    ? normalizeHermesHomeRoot(configuredNoodlesHome, pathModule)
    : platformDefaultHermesHome(home, env, platform, 'hermes')

  if (pathsOverlap(spqrHome, noodlesHome, pathModule)) {
    throw new Error('SPQR runtime home must not overlap Noodles runtime home')
  }

  return spqrHome
}

export function platformDefaultHermesHome(home, env = process.env, platform = process.platform, product = 'hermes') {
  if (product === 'spqr') {
    if (platform === 'win32') {
      const base = (env.LOCALAPPDATA || '').trim() || path.win32.join(home, 'AppData', 'Local')
      return path.win32.join(base, 'spqr')
    }
    return path.posix.join(home, '.spqr')
  }
  const suffix = env.HERMES_DATA_DIR_SUFFIX || ''
  if (platform === 'win32') {
    const base = (env.LOCALAPPDATA || '').trim() || path.win32.join(home, 'AppData', 'Local')
    return path.win32.join(base, 'hermes') + suffix
  }
  return path.posix.join(home, '.hermes') + suffix
}

export function resolveDesktopUserData(defaultPath, env = process.env) {
  return env.HERMES_DESKTOP_USER_DATA_DIR
    ? path.resolve(env.HERMES_DESKTOP_USER_DATA_DIR)
    : defaultPath + (env.HERMES_DATA_DIR_SUFFIX || '')
}

export function resolveDesktopHermesHome({ home, env = process.env, platform = process.platform, directoryExists = () => false, readWindowsHome = () => null, product = 'hermes' }) {
  const paths = platform === 'win32' ? path.win32 : path.posix
  if (product === 'spqr') {
    // Keep development/fresh-install rehearsals isolated while production SPQR
    // gets a stable data root independent from Noodles' runtime home.
    return resolveSpqrHome({ home, env, pathModule: paths, platform, readWindowsHome })
  }
  if (env.HERMES_HOME) {
    return normalizeHermesHomeRoot(env.HERMES_HOME, paths)
  }
  // Fresh-install rehearsals must not touch the real Hermes home.
  if (env.HERMES_DESKTOP_USER_DATA_DIR) {
    return paths.join(paths.resolve(env.HERMES_DESKTOP_USER_DATA_DIR), 'hermes-home')
  }
  if (platform === 'win32' && env.HERMES_HOME === undefined) {
    // Explorer can miss setx changes. An explicit empty value opts out of that fallback.
    const registryHome = readWindowsHome()
    if (registryHome) {
      return normalizeHermesHomeRoot(registryHome, paths)
    }
  }
  const defaultHome = platformDefaultHermesHome(home, env, platform)
  // Keep the legacy migration for ordinary installs, not isolated suffix runs.
  if (platform === 'win32' && !env.HERMES_DATA_DIR_SUFFIX) {
    const legacy = paths.join(home, '.hermes')
    if (!directoryExists(defaultHome) && directoryExists(legacy)) {
      return legacy
    }
  }
  return defaultHome
}
