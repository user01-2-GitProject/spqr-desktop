// @vitest-environment jsdom

import { beforeEach, describe, expect, it, test, vi } from 'vitest'

import type { BridgeApi } from './types'
import { loadSpqrRoster, resolveSpqrSlot, SPQR_SLOT_KEY, agentLabel } from './roster'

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

// Jimmy (2026-11-19): "selecting bots there are 3 omp's?" — pickers showed bare
// ids; these are the real Rubicon descriptions from bridge.local.toml.
describe('agentLabel', () => {
  it('tells the omp-based agents apart by their engine', () => {
    expect(agentLabel({ id: 'omp', description: 'OMP on Gemini Flash (free Antigravity plan), bwrap sandbox: writes only in the job folder' })).toBe('omp · Gemini Flash')
    expect(agentLabel({ id: 'omp-fast', description: 'OMP on Cerebras qwen-3.8-27b (free API key, ~4s), bwrap sandbox' })).toBe('omp-fast · Cerebras qwen-3.8-27b')
    expect(agentLabel({ id: 'omp-local', description: 'Local qwen2.5-coder:7b via Ollama, no tools: answers from the prompt only' })).toBe('omp-local · Local qwen2.5-coder:7b via Ollama')
    expect(agentLabel({ id: 'puq', description: 'PUQ on local llama3.2 (2 GB): lightweight, private, read-only' })).toBe('puq · local llama3.2')
  })

  it('falls back to the bare id when the description adds nothing', () => {
    expect(agentLabel({ id: 'iggy', description: 'iggy (Muse Spark) — personal agent' })).toBe('iggy')
    expect(agentLabel({ id: 'codex', description: '' })).toBe('codex')
    expect(agentLabel({ id: 'codex' })).toBe('codex')
    // A user-named agent with regex characters must not break every picker.
    expect(agentLabel({ id: 'c++', description: 'C++ on local tools' })).toBe('c++ · local tools')
  })
})
