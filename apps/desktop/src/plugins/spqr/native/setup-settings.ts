/**
 * SPQR's own machine-local settings that the first-launch setup writes:
 * whether setup has run, where the SPQR Bridge folder is, and which folder is
 * the Library of Alexandria. Main process only; the renderer never supplies a
 * path except through a validated setup action.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export interface SetupSettings {
  version: 1
  onboarded: boolean
  bridgeRepo: string | null
  libraryPath: string | null
}

export const SETUP_SETTINGS_FILE = 'spqr-setup.json'

const EMPTY: SetupSettings = { version: 1, onboarded: false, bridgeRepo: null, libraryPath: null }

const absoluteOrNull = (value: unknown) => (typeof value === 'string' && path.isAbsolute(value) ? value : null)

/** Missing or unreadable settings read as "not set up yet", never as an error. */
export function readSetupSettings(userData: string): SetupSettings & { exists: boolean } {
  try {
    const raw = JSON.parse(readFileSync(path.join(userData, SETUP_SETTINGS_FILE), 'utf8')) as Partial<SetupSettings>

    return {
      exists: true,
      version: 1,
      onboarded: raw.onboarded === true,
      bridgeRepo: absoluteOrNull(raw.bridgeRepo),
      libraryPath: absoluteOrNull(raw.libraryPath)
    }
  } catch {
    return { ...EMPTY, exists: false }
  }
}

/** Atomic write (temp file + rename) so a crash never leaves half a settings file. */
export function writeSetupSettings(userData: string, next: Partial<Omit<SetupSettings, 'version'>>): SetupSettings {
  const { exists: _exists, ...current } = readSetupSettings(userData)
  const merged: SetupSettings = { ...current, ...next, version: 1 }
  const file = path.join(userData, SETUP_SETTINGS_FILE)
  const temp = `${file}.${process.pid}.tmp`

  mkdirSync(userData, { recursive: true })
  writeFileSync(temp, `${JSON.stringify(merged, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, file)

  return merged
}
