import { expect, test, vi } from 'vitest'

import type { BridgeApi } from '../bridge/types'
import { clipContext, MAX_CONTEXT_CHARS, TaskStillRunning, taskOutcome, waitForBridgeTask } from './runtime'

test('waits until the task ends', async () => {
  const get = vi.fn()
    .mockResolvedValueOnce({ task_id: 't', state: 'running', terminal: false })
    .mockResolvedValueOnce({ task_id: 't', state: 'succeeded', terminal: true, result_text: ' done ' })
  const view = await waitForBridgeTask({ get } as unknown as BridgeApi, 's', 't')

  expect(taskOutcome(view)).toEqual({ ok: true, text: 'done' })
  expect(get).toHaveBeenCalledWith({ slot: 's', task_id: 't', wait_seconds: 5 })
})

test('gives up waiting after the limit instead of polling forever', async () => {
  let clock = 0
  const get = vi.fn(async () => {
    clock += 60_000

    return { task_id: 't', state: 'running', terminal: false }
  })

  await expect(waitForBridgeTask({ get } as unknown as BridgeApi, 's', 't', 120_000, () => clock)).rejects.toBeInstanceOf(TaskStillRunning)
  expect(get.mock.calls.length).toBeLessThan(5)
})

test('a failed task reports its error, then stderr, then its state', () => {
  expect(taskOutcome({ task_id: 't', agent_id: 'a', state: 'failed', terminal: true, error: 'boom' })).toEqual({ ok: false, text: 'boom' })
  expect(taskOutcome({ task_id: 't', agent_id: 'a', state: 'failed', terminal: true, stderr_tail: ' trace ' })).toEqual({ ok: false, text: 'trace' })
  expect(taskOutcome({ task_id: 't', agent_id: 'a', state: 'refused', terminal: true })).toEqual({ ok: false, text: 'Task refused.' })
})

test('a bare Bridge error gets the agent\'s own error line', () => {
  const stderr = '691 |  throw new Error(...)\nerror: Failed to load pi_natives native addon for linux-x64 (modern).\n\nTried: ...'
  expect(taskOutcome({ task_id: 't', agent_id: 'puq', state: 'failed', terminal: true, error: 'exit 1: malformed_output: empty output', stderr_tail: stderr }))
    .toEqual({ ok: false, text: 'exit 1: malformed_output: empty output (error: Failed to load pi_natives native addon for linux-x64 (modern).)' })
})

test('an oversized context keeps its start and end and fits the Bridge limit', () => {
  const context = 'ROLE\n' + 'r'.repeat(30_000) + '\nCLOSING RULE'
  const clipped = clipContext(context)

  expect(clipped.length).toBeLessThanOrEqual(MAX_CONTEXT_CHARS)
  expect(clipped.startsWith('ROLE')).toBe(true)
  expect(clipped.endsWith('CLOSING RULE')).toBe(true)
  expect(clipContext('small')).toBe('small')
})
