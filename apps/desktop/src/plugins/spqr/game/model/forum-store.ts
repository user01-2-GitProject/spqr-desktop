import { atom, computed } from 'nanostores'

import { createForumWorld, FORUM_WORLD } from './forum'
import type { ForumWorld } from './forum'
import type { StationDocument } from './station'

export const FORUM_STATION_SAVE_SCHEMA = 'spqr.forum.station'
export const FORUM_STATION_SAVE_VERSION = 3
export const FORUM_STATION_HISTORY_LIMIT = 30

/**
 * Version 1 saves live here and this build never rewrites them, so an older
 * build (Jimmy's live `dist` is one) still finds the layout it wrote.
 */
export const FORUM_STATION_STORAGE_KEY_V1 = 'spqr.station.forum'
export const FORUM_STATION_STORAGE_KEY_V2 = 'spqr.station.forum.v2'
/** Colosseum layouts never overwrite or load the incompatible Forum geometry. */
export const FORUM_STATION_STORAGE_KEY = 'spqr.station.forum.v3'

export interface ForumStationHistory {
  present: StationDocument
  past: StationDocument[]
  future: StationDocument[]
}

export type ForumStationEditResult = { ok: true } | { ok: false; message: string }

type ForumStationSave = ForumStationHistory & {
  schema: typeof FORUM_STATION_SAVE_SCHEMA
  version: typeof FORUM_STATION_SAVE_VERSION
}

function cloneStation(station: StationDocument): StationDocument {
  return structuredClone(station)
}

function validateStation(value: unknown): StationDocument | null {
  if (typeof value !== 'object' || value === null) {return null}

  try {
    return createForumWorld(1, undefined, value as StationDocument).station
  } catch {
    return null
  }
}

function initialHistory(): ForumStationHistory {
  return { present: cloneStation(FORUM_WORLD.station), past: [], future: [] }
}

function parseSave(raw: string | null): ForumStationHistory | null {
  if (!raw) {return null}

  let value: unknown

  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }

  if (typeof value !== 'object' || value === null) {return null}

  const saved = value as { schema?: string; version?: number; present?: unknown; past?: unknown; future?: unknown }

  if (saved.schema === FORUM_STATION_SAVE_SCHEMA && saved.version === FORUM_STATION_SAVE_VERSION) {
    const present = validateStation(saved.present)
    const past = Array.isArray(saved.past) ? saved.past.map(validateStation) : []
    const future = Array.isArray(saved.future) ? saved.future.map(validateStation) : []

    if (!present || past.some(station => !station) || future.some(station => !station)) {return null}

    return {
      present,
      past: past.filter((station): station is StationDocument => Boolean(station)).slice(-FORUM_STATION_HISTORY_LIMIT),
      future: future.filter((station): station is StationDocument => Boolean(station)).slice(-FORUM_STATION_HISTORY_LIMIT)
    }
  }

  return null
}

function loadHistory(): { history: ForumStationHistory; shouldPersist: boolean; unplaced: string[] } {
  if (typeof window === 'undefined') {return { history: initialHistory(), shouldPersist: false, unplaced: [] }}

  try {
    const current = parseSave(window.localStorage.getItem(FORUM_STATION_STORAGE_KEY))

    return current
      ? { history: current, shouldPersist: false, unplaced: [] }
      : { history: initialHistory(), shouldPersist: false, unplaced: [] }
  } catch {
    return { history: initialHistory(), shouldPersist: false, unplaced: [] }
  }
}

const loaded = loadHistory()

export const $forumStationHistory = atom<ForumStationHistory>(loaded.history)
export const $forumStation = computed($forumStationHistory, history => history.present)
export const $forumWorld = computed($forumStation, station => createForumWorld(1, undefined, station))

const $migrationUnplaced = atom<string[]>(loaded.unplaced)

/**
 * New fixtures the last migration could not place. It shrinks to nothing as
 * they are placed, so the Colosseum status line can ask for space exactly while the
 * problem exists.
 */
export const $forumUnplacedFixtures = computed([$migrationUnplaced, $forumStation], (unplaced, station) => {
  const placed = new Set(station.props.map(prop => prop.type))

  return unplaced.filter(type => !placed.has(type))
})

export function getForumWorld(): ForumWorld {
  return $forumWorld.get()
}

function persistHistory(history: ForumStationHistory): void {
  if (typeof window === 'undefined') {return}

  try {
    const save: ForumStationSave = {
      schema: FORUM_STATION_SAVE_SCHEMA,
      version: FORUM_STATION_SAVE_VERSION,
      present: history.present,
      past: history.past,
      future: history.future
    }

    window.localStorage.setItem(FORUM_STATION_STORAGE_KEY, JSON.stringify(save))
  } catch {
    // The current session remains usable if browser storage is unavailable or full.
  }
}

$forumStationHistory.listen(persistHistory)

if (loaded.shouldPersist) {persistHistory(loaded.history)}

export function editForumStation(edit: (station: StationDocument) => StationDocument): ForumStationEditResult {
  const current = $forumStationHistory.get()

  try {
    const next = edit(cloneStation(current.present))
    const validated = validateStation(next)

    if (!validated) {return { ok: false, message: 'That edit would make the Colosseum layout invalid.' }}
    if (JSON.stringify(validated) === JSON.stringify(current.present)) {return { ok: true }}

    $forumStationHistory.set({
      present: validated,
      past: [...current.past, cloneStation(current.present)].slice(-FORUM_STATION_HISTORY_LIMIT),
      future: []
    })

    return { ok: true }
  } catch {
    return { ok: false, message: 'That edit would make the Colosseum layout invalid.' }
  }
}

export function undoForumStationEdit(): boolean {
  const current = $forumStationHistory.get()
  const previous = current.past.at(-1)

  if (!previous) {return false}

  $forumStationHistory.set({
    present: previous,
    past: current.past.slice(0, -1),
    future: [...current.future, cloneStation(current.present)].slice(-FORUM_STATION_HISTORY_LIMIT)
  })

  return true
}

export function redoForumStationEdit(): boolean {
  const current = $forumStationHistory.get()
  const next = current.future.at(-1)

  if (!next) {return false}

  $forumStationHistory.set({
    present: next,
    past: [...current.past, cloneStation(current.present)].slice(-FORUM_STATION_HISTORY_LIMIT),
    future: current.future.slice(0, -1)
  })

  return true
}

export function resetForumStation(): void {
  $forumStationHistory.set(initialHistory())
}
