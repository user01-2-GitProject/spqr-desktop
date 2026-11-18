import { describe, expect, it } from 'vitest'

import { ACTION_ROOMS, dutyKey, dutyPlan, REST_ROOMS, WORK_ROOM } from './duty'

describe('where a unit belongs', () => {
  it('works in its task room while the task is queued or running', () => {
    expect(dutyPlan({ taskState: 'running', taskRoomId: 'tabularium', restIndex: 0 })).toEqual({ kind: 'work', roomId: 'tabularium' })
    expect(dutyPlan({ taskState: 'queued', taskRoomId: null, restIndex: 0 })).toEqual({ kind: 'work', roomId: WORK_ROOM })
  })

  it('rests in the Ambulacra when free, spread over both walkways', () => {
    expect(dutyPlan({ taskState: null, taskRoomId: null, restIndex: 0 })).toEqual({ kind: 'rest', roomId: REST_ROOMS[0] })
    expect(dutyPlan({ taskState: 'succeeded', taskRoomId: 'curia', restIndex: 1 })).toEqual({ kind: 'rest', roomId: REST_ROOMS[1] })
    expect(dutyPlan({ taskState: 'cancelled', taskRoomId: null, restIndex: 2 })).toEqual({ kind: 'rest', roomId: REST_ROOMS[0] })
  })

  it('stays where it stopped on failure, refusal, exhausted usage or an unknown state — never reads as idle', () => {
    for (const state of ['failed', 'timed_out', 'no_progress', 'usage_exhausted', 'something-new']) {
      expect(dutyPlan({ taskState: state, taskRoomId: 'basilica', restIndex: 0 })).toEqual({ kind: 'stay' })
    }
  })

  it('maps the Bridge signature actions to their rooms', () => {
    expect(ACTION_ROOMS).toMatchObject({ 'convene-curia': 'curia', 'hold-hearing': 'basilica', 'audit-records': 'tabularium', 'dispatch-legion': 'praetorium' })
  })

  it('re-routes only when the duty really changes', () => {
    const running = { taskId: 't1', taskState: 'running', taskRoomId: 'curia' }
    const queued = { ...running, taskState: 'queued' }

    expect(dutyKey(queued, dutyPlan({ ...queued, restIndex: 0 }))).toBe(dutyKey(running, dutyPlan({ ...running, restIndex: 0 })))
    const next = { taskId: 't2', taskState: 'running', taskRoomId: 'curia' }
    expect(dutyKey(next, dutyPlan({ ...next, restIndex: 0 }))).not.toBe(dutyKey(running, dutyPlan({ ...running, restIndex: 0 })))
  })
})
