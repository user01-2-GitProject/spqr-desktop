/**
 * Where a Colosseum unit belongs, from what its agent is really doing.
 *
 * The Colosseum is watched, not played: units walk on their own so the map
 * reads as a truthful picture of the Bridge. Room ids are the stable design
 * ids (see design/colosseum-level-v3.json):
 *
 *   atrium      Harena          the work itself (default for a task)
 *   basilica    Pulvinar        judgment: hearings, combining reports
 *   curia       Podium          deliberation
 *   praetorium  Hypogeum        dispatch
 *   tabularium  Armamentarium   audits and records
 *   west-garden / east-garden   Ambulacra: rest between duties
 *
 * Only queued/running work and rest move a unit. A failed, refused, exhausted
 * or unrecognised state leaves the unit where it is, so the map shows where it
 * stopped instead of pretending it went back to rest.
 */

export const WORK_ROOM = 'atrium'
export const JUDGMENT_ROOM = 'basilica'
export const REST_ROOMS = ['west-garden', 'east-garden'] as const

/** Bridge signature actions → the room that kind of work happens in. */
export const ACTION_ROOMS: Readonly<Record<string, string>> = {
  'convene-curia': 'curia',
  'hold-hearing': 'basilica',
  'audit-records': 'tabularium',
  'dispatch-legion': 'praetorium'
}

const ACTIVE = new Set(['queued', 'running'])
/** States after which the agent is simply free again. */
const AT_REST = new Set(['succeeded', 'cancelled', 'interrupted'])

export type DutyPlan =
  | { kind: 'work'; roomId: string }
  | { kind: 'rest'; roomId: string }
  | { kind: 'stay' }

export function isActiveTaskState(state: string | null): boolean {
  return state !== null && ACTIVE.has(state)
}

/**
 * @param restIndex spreads resting units over the Ambulacra so they do not
 *   all queue for one walkway.
 */
export function dutyPlan(input: { taskState: string | null; taskRoomId: string | null; restIndex: number }): DutyPlan {
  const { taskState, taskRoomId } = input

  if (isActiveTaskState(taskState)) {return { kind: 'work', roomId: taskRoomId ?? WORK_ROOM }}

  if (taskState === null || AT_REST.has(taskState)) {
    return { kind: 'rest', roomId: REST_ROOMS[Math.abs(input.restIndex) % REST_ROOMS.length]! }
  }

  return { kind: 'stay' }
}

/** A key that changes exactly when a unit should be (re)routed. */
export function dutyKey(input: { taskId: string | null; taskState: string | null; taskRoomId: string | null }, plan: DutyPlan): string {
  if (plan.kind === 'stay') {return `stay:${input.taskId ?? ''}:${input.taskState ?? ''}`}

  return `${plan.kind}:${plan.roomId}:${plan.kind === 'work' ? input.taskId ?? '' : ''}`
}
