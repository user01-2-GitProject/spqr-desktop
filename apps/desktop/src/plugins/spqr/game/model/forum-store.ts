import { atom, computed } from 'nanostores'

import { createForumWorld, FORUM_WORLD } from './forum'
import type { ForumWorld } from './forum'
import type { StationDocument } from './station'

export const FORUM_STATION_SAVE_SCHEMA = 'spqr.forum.station'
export const FORUM_STATION_SAVE_VERSION = 1
export const FORUM_STATION_HISTORY_LIMIT = 30

const STORAGE_KEY = 'spqr.station.forum'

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

function loadHistory(): { history: ForumStationHistory; migrated: boolean } {
  if (typeof window === 'undefined') {return { history: initialHistory(), migrated: false }}

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)

    if (!raw) {return { history: initialHistory(), migrated: false }}
    const value: unknown = JSON.parse(raw)

    if (typeof value !== 'object' || value === null) {return { history: initialHistory(), migrated: false }}

    const saved = value as Partial<ForumStationSave> & { station?: unknown }

    if (saved.schema === FORUM_STATION_SAVE_SCHEMA && saved.version === FORUM_STATION_SAVE_VERSION) {
      const present = validateStation(saved.present)
      const past = Array.isArray(saved.past) ? saved.past.map(validateStation) : []
      const future = Array.isArray(saved.future) ? saved.future.map(validateStation) : []

      if (!present || past.some(station => !station) || future.some(station => !station)) {
        return { history: initialHistory(), migrated: false }
      }

      return {
        history: {
          present,
          past: past.filter((station): station is StationDocument => Boolean(station)).slice(-FORUM_STATION_HISTORY_LIMIT),
          future: future.filter((station): station is StationDocument => Boolean(station)).slice(-FORUM_STATION_HISTORY_LIMIT)
        },
        migrated: false
      }
    }

    // Pre-envelope development saves stored the station document directly.
    const legacySchema = (value as Partial<StationDocument>).schema === 'starnet.station'
    const legacy = legacySchema ? validateStation(value) : validateStation(saved.station)

    return legacy
      ? { history: { present: legacy, past: [], future: [] }, migrated: true }
      : { history: initialHistory(), migrated: false }
  } catch {
    return { history: initialHistory(), migrated: false }
  }
}

const loaded = loadHistory()

export const $forumStationHistory = atom<ForumStationHistory>(loaded.history)
export const $forumStation = computed($forumStationHistory, history => history.present)
export const $forumWorld = computed($forumStation, station => createForumWorld(1, undefined, station))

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

    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(save))
  } catch {
    // The current session remains usable if browser storage is unavailable or full.
  }
}

$forumStationHistory.listen(persistHistory)

if (loaded.migrated) {persistHistory(loaded.history)}

export function editForumStation(edit: (station: StationDocument) => StationDocument): ForumStationEditResult {
  const current = $forumStationHistory.get()

  try {
    const next = edit(cloneStation(current.present))
    const validated = validateStation(next)

    if (!validated) {return { ok: false, message: 'That edit would make the Forum layout invalid.' }}
    if (JSON.stringify(validated) === JSON.stringify(current.present)) {return { ok: true }}

    $forumStationHistory.set({
      present: validated,
      past: [...current.past, cloneStation(current.present)].slice(-FORUM_STATION_HISTORY_LIMIT),
      future: []
    })

    return { ok: true }
  } catch {
    return { ok: false, message: 'That edit would make the Forum layout invalid.' }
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
