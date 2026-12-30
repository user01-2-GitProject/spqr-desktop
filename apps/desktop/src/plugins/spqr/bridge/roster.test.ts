// @vitest-environment jsdom

import { beforeEach, describe, expect, it, test, vi } from 'vitest'

import { $spqrRoster, agentChoiceLabel, agentLabel, agentProblem, jobRefusalText, loadSpqrRoster, resolveSpqrSlot, SPQR_SLOT_KEY } from './roster'
import type { BridgeApi } from './types'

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

test.each([
  'bridge client exited (2): spqr-connect: unauthenticated: authentication required',
  'bridge client exited (3): expired token'
])('says in plain language that a slot token is not accepted: %s', async reason => {
  const bridge = api(['spqr-desktop'])
  vi.mocked(bridge.agents).mockRejectedValue(new Error(`Error invoking remote method 'spqr:bridge:agents': Error: ${reason}`))

  expect((await loadSpqrRoster(bridge)).error).toBe('Rubicon does not accept the token of this slot. It may have expired or been replaced, so the slot needs a new token.')
})

test('a refused slot is still the selected slot, so no other slot is shown in its place', async () => {
  const bridge = api(['codex', 'spqr-desktop'])
  await loadSpqrRoster(bridge)
  localStorage.setItem(SPQR_SLOT_KEY, 'codex')
  vi.mocked(bridge.agents).mockRejectedValue(new Error('expired token'))

  expect((await loadSpqrRoster(bridge, true)).slot).toBe('codex')
})

test('keeps other Rubicon errors, without the technical prefix, until a read succeeds', async () => {
  const bridge = api(['spqr-desktop'])
  vi.mocked(bridge.agents).mockRejectedValueOnce(new Error("Error invoking remote method 'spqr:bridge:agents': Error: list_agents timed out"))
  await loadSpqrRoster(bridge)
  const again = loadSpqrRoster(bridge, true)

  expect($spqrRoster.get().error).toBe('list_agents timed out')
  expect((await again).error).toBe('')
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

test('an agent without usage takes no jobs, and each state says what to do', async () => {
  localStorage.setItem(SPQR_SLOT_KEY, 'caesar')
  const bridge = api(['caesar'])
  const states = { codex: 'on', claude: 'out_of_usage', omp: 'off', agy: 'not_set_up', old: undefined }
  vi.mocked(bridge.agents).mockResolvedValue({
    agents: Object.entries(states).map(([id, status]) => ({ id, status, enabled: status === 'on' || status === 'out_of_usage' })),
    max_timeout_seconds: 60
  } as unknown as Awaited<ReturnType<BridgeApi['agents']>>)

  const { agents } = await loadSpqrRoster(bridge)

  expect(agents.map(agent => [agentChoiceLabel(agent), agentProblem(agent)])).toEqual([
    ['codex', ''],
    ['claude (out of usage)', 'claude is out of usage. Turn it on again in Party.'],
    ['omp (off)', 'omp is off. Turn it on in Party.'],
    ['agy (not set up)', 'agy is not set up. Party shows what is missing.'],
    ['old (unavailable)', 'old is not available in Rubicon right now.']
  ])
})

test.each([
  ["agent_disabled: agent 'codex' is switched off", 'codex is off. Turn it on in Party.'],
  ["agent_disabled: agent 'omp' is disabled by server policy", 'omp is off. Turn it on in Party.'],
  ["usage_stopped: 'claude' stopped on usage; waiting for Jimmy to clear it", 'claude is out of usage. Turn it on again in Party.'],
  ['scope_revoked: agent_disabled at launch; not started', 'The agent was turned off before this job started. Turn it on in Party.'],
  ['exit 1: token expired', 'exit 1: token expired']
])('a refused job says where the switch is: %s', (reason, text) => {
  expect(jobRefusalText(reason)).toBe(text)
})
