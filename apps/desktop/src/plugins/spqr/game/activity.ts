/**
 * The Forum's agentic-activity readout.
 *
 * Jimmy's requirement is that the world represent REAL agentic activity. So
 * every posture here is backed by a state transition the Bridge actually
 * reports; nothing invents motion. An unrecognised state becomes an explicit
 * `incognitus` rather than silently reading as idle, because a world that
 * guesses is worse than one that admits it does not know.
 *
 * Known and accepted limitation: this reflects Forum-dispatched work. An agent
 * busy in a herdr pane looks idle. See the gap list in `design/ISOMETRIC-SPEC.md`.
 */

import type { ActivityRole } from './items/catalog'
import { itemFor } from './items/catalog'
import type { ProjectedProp, StationProjection } from './model/station'

export type Posture =
  | 'clausus'
  | 'absens'
  | 'disponibilis'
  | 'laborans'
  | 'perfectus'
  | 'impeditus'
  | 'vacans'
  | 'solitarius'
  | 'defessus'
  | 'recusat'
  | 'incognitus'

export type ActivityInput = {
  available: boolean
  /**
   * Whether the Bridge daemon is up. Optional and true by default: when the
   * daemon is down the roster empties, so units read as `absens` rather than
   * `clausus`. Pass it explicitly once a liveness signal exists (gap 4 in
   * `design/ISOMETRIC-SPEC.md`).
   */
  bridgeOnline?: boolean
  taskState: string | null
  /** Role of the fixture in the task's room, when the task names one. */
  fixtureRole?: ActivityRole | null
  destinationSealed?: boolean
}

export type ActivityReading = {
  posture: Posture
  label: string
  latin: string
  /** Fixture the unit belongs at, or null when it belongs in open floor. */
  role: ActivityRole | null
  atFixture: boolean
  reason: string
}

const ACTIVE_STATES = new Set(['queued', 'running'])
const FAILED_STATES = new Set(['failed', 'timed_out'])
const USAGE_STATES = new Set(['usage_exhausted', 'usage_stopped'])
const REFUSAL_STATES = new Set(['round_cap_reached', 'retry_cap_reached', 'no_progress'])

function reading(
  posture: Posture,
  label: string,
  latin: string,
  role: ActivityRole | null,
  atFixture: boolean,
  reason: string
): ActivityReading {
  return { posture, label, latin, role, atFixture, reason }
}

/** Reads one unit's world behaviour from the signals the Bridge really reports. */
export function readActivity(input: ActivityInput): ActivityReading {
  const { available, taskState } = input
  const bridgeOnline = input.bridgeOnline ?? true
  const fixtureRole = input.fixtureRole ?? null
  const sealed = input.destinationSealed ?? false

  if (!bridgeOnline) {
    return reading('clausus', 'Gates shut', 'portae clausae', null, false,
      'Bridge daemon is not running, so no duty can be carried.')
  }

  if (!available) {
    return reading('absens', 'Not enlisted', 'reiectus', null, false,
      'Agent is absent from the Bridge roster; saved progress is kept but hidden.')
  }

  if (taskState === null) {
    return reading('disponibilis', 'Available', 'disponibilis', 'idle', true,
      'No duty assigned; waiting by the fountains.')
  }

  if (USAGE_STATES.has(taskState)) {
    return reading('defessus', 'Usage exhausted', 'defessus', fixtureRole, true,
      'Usage is exhausted. This is a hard stop until usage_cleared is recorded in the registry.')
  }

  if (REFUSAL_STATES.has(taskState)) {
    return reading('recusat', 'Refusing further duty', 'recusat', null, false,
      `The lineage's rounds are spent (${taskState}); no new duty will be taken.`)
  }

  if (ACTIVE_STATES.has(taskState)) {
    if (sealed) {
      return reading('impeditus', 'Blocked', 'ostium clausum', fixtureRole, false,
        'ostium clausum: the room is sealed and the route is blocked.')
    }

    return reading('laborans', 'Working', 'laborans', fixtureRole, true,
      `Duty is ${taskState}; working at the room's fixture.`)
  }

  if (FAILED_STATES.has(taskState)) {
    return reading('impeditus', 'Blocked', 'impeditus', fixtureRole, true,
      `Duty ended ${taskState}; the agent remains at the fixture that failed.`)
  }

  if (taskState === 'succeeded') {
    return reading('perfectus', 'Complete', 'perfectus', null, false,
      'Duty complete; stepping clear of the fixture and returning to available.')
  }

  if (taskState === 'cancelled') {
    return reading('vacans', 'Countermanded', 'vacans', null, false,
      'Duty was cancelled; returning to the Emperor’s Court.')
  }

  if (taskState === 'interrupted') {
    return reading('solitarius', 'Interrupted', 'solitarius', null, false,
      'The Bridge restarted mid-duty; the agent is left without one and its route is cleared.')
  }

  return reading('incognitus', 'Unknown state', 'incognitus', null, false,
    `Bridge reported an unrecognised task state: ${taskState}. Showing it as unknown rather than guessing.`)
}

/** Every placed fixture, grouped by the room zone that contains it. */
export function fixturesByRoom(projection: StationProjection): Record<string, ProjectedProp[]> {
  const grouped: Record<string, ProjectedProp[]> = {}

  for (const prop of projection.props) {
    const zoneId = projection.zoneAt({ x: prop.x, y: prop.y })

    if (!zoneId) {continue}

    const bucket = grouped[zoneId] ?? []

    bucket.push(prop)
    grouped[zoneId] = bucket
  }

  return grouped
}

/**
 * The fixture a unit occupies when working in a room. Rooms hold at most one
 * fixture today; if that ever changes, the first in authored order wins so the
 * choice stays deterministic.
 */
export function fixtureForRoom(projection: StationProjection, roomId: string): ProjectedProp | null {
  return fixturesByRoom(projection)[roomId]?.[0] ?? null
}

/** The activity role of the fixture in a room, for feeding {@link readActivity}. */
export function fixtureRoleForRoom(projection: StationProjection, roomId: string): ActivityRole | null {
  const fixture = fixtureForRoom(projection, roomId)

  return fixture ? itemFor(fixture.type)?.activityRole ?? null : null
}
