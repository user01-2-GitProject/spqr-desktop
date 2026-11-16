// @vitest-environment jsdom

import { beforeEach, expect, test, vi } from 'vitest'

import type { BridgeApi } from './types'
import { loadSpqrRoster, resolveSpqrSlot, SPQR_SLOT_KEY } from './roster'

beforeEach(() => localStorage.clear())

function api(slots: string[]): BridgeApi {
  return {
    status: vi.fn(async () => ({ configDir: '', repo: '/spqr', daemonRunning: true, scriptFound: true, slots })),
    agents: vi.fn(async () => ({
      agents: ['claude', 'codex', 'gemini', 'iggy', 'omp'].map(id => ({ id, adapter: id, enabled: true, access_modes: ['read_only'], write_possible_with_grant: false, description: '', limitations: [] })),
      max_timeout_seconds: 60
    }))
  } as unknown as BridgeApi
}

test('resolves the one SPQR slot in saved, Brain, desktop, then first order', () => {
  const slots = ['first', 'brain', 'spqr-desktop', 'saved']

  expect(resolveSpqrSlot(slots, 'saved', 'brain')).toBe('saved')
  expect(resolveSpqrSlot(slots, 'missing', 'brain')).toBe('brain')
  expect(resolveSpqrSlot(slots, 'missing', 'also-missing')).toBe('spqr-desktop')
  expect(resolveSpqrSlot(['first', 'second'], '', '')).toBe('first')
})

test('coalesces every roster consumer into one selected-slot connection', async () => {
  localStorage.setItem(SPQR_SLOT_KEY, 'spqr-desktop')
  const bridge = api(['caesar', 'spqr-desktop', 'codex'])
  const [first, second, third] = await Promise.all([
    loadSpqrRoster(bridge),
    loadSpqrRoster(bridge),
    loadSpqrRoster(bridge)
  ])

  expect(bridge.status).toHaveBeenCalledTimes(1)
  expect(bridge.agents).toHaveBeenCalledTimes(1)
  expect(bridge.agents).toHaveBeenCalledWith('spqr-desktop')
  expect(first.agents).toHaveLength(5)
  expect(new Set(first.agents.map(agent => agent.id)).size).toBe(5)
  expect(second).toEqual(first)
  expect(third).toEqual(first)
})
