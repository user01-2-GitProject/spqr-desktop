import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { useCallback, useEffect } from 'react'

import { rehomeWorkflowOccupants } from '../workflow/layout'
import { $workflowLayout, updateWorkflowLayout } from '../workflow/store'

import type { AgentState, BridgeAgent, BridgeApi, BridgeStatus } from './types'

export const SPQR_SLOT_KEY = 'spqr:slot:v1'
export const SPQR_SLOT_EVENT = 'spqr:slot-change'

const TOKEN_REFUSED = /unauthenticated|authentication required|expired (token|credential)|(token|credential) expired/i

/** Replaces the Bridge's own words for a job refused because of an agent's switch or usage. */
export function jobRefusalText(text: string): string {
  const off = /agent '([^']+)' is (?:switched off|disabled by server policy)/.exec(text)?.[1]
  const spent = /'([^']+)' stopped on usage/.exec(text)?.[1]

  if (off) {return `${off} is off. Turn it on in Party.`}

  if (spent) {return `${spent} is out of usage. Turn it on again in Party.`}

  return text.includes('agent_disabled at launch') ? 'The agent was turned off before this job started. Turn it on in Party.' : text
}

/** What the user can read and act on, from an error of the Rubicon IPC. */
export function bridgeErrorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)

  return TOKEN_REFUSED.test(text)
    ? 'Rubicon does not accept the token of this slot. It may have expired or been replaced, so the slot needs a new token.'
    : jobRefusalText(text.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
}

export interface RosterAgent extends BridgeAgent { slot: string }

/** The engine part of a Rubicon agent description, e.g. "OMP on Gemini Flash
 *  (free Antigravity plan), bwrap …" → "Gemini Flash". Several agents run on
 *  omp, so pickers need this to tell omp, omp-local, omp-fast and puq apart. */
export function agentEngine(agent: { id: string; description?: string }): string {
  const first = (agent.description ?? '').split(/[(,;]| — | - /)[0]!.trim()
  const id = agent.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const engine = first.replace(new RegExp(`^(${id}|omp|pi)\\s+on\\s+`, 'i'), '').trim()

  return engine && engine.toLowerCase() !== agent.id.toLowerCase() ? engine : ''
}

/** "omp · Gemini Flash": the agent id with the engine that runs it, for pickers. */
export function agentLabel(agent: { id: string; description?: string }): string {
  const engine = agentEngine(agent)

  return engine ? `${agent.id} · ${engine}` : agent.id
}

const NO_JOBS: Record<Exclude<AgentState, 'on'>, { label: string; reason: string }> = {
  off: { label: 'off', reason: 'is off. Turn it on in Party.' },
  out_of_usage: { label: 'out of usage', reason: 'is out of usage. Turn it on again in Party.' },
  not_set_up: { label: 'not set up', reason: 'is not set up. Party shows what is missing.' }
}

type Availability = Pick<BridgeAgent, 'enabled' | 'id' | 'status'>

const noJobs = ({ status }: Availability) => status && status !== 'on' ? NO_JOBS[status] : undefined

/** `agentLabel` for a picker, with the state of an agent that takes no jobs: "omp · Gemini Flash (off)". */
export function agentChoiceLabel(agent: Availability & { description?: string }): string {
  return agent.enabled ? agentLabel(agent) : `${agentLabel(agent)} (${noJobs(agent)?.label ?? 'unavailable'})`
}

/** Why an agent takes no jobs and where to change that; empty when it takes them. */
export function agentProblem(agent: Availability): string {
  return agent.enabled ? '' : `${agent.id} ${noJobs(agent)?.reason ?? 'is not available in Rubicon right now.'}`
}

export interface SpqrRoster {
  agents: RosterAgent[]
  error: string
  loading: boolean
  maxTimeoutSeconds?: number
  slot: string
  status?: BridgeStatus
}

const emptyRoster = (): SpqrRoster => ({ agents: [], error: '', loading: false, slot: '' })

export const $spqrRoster = atom<SpqrRoster>(emptyRoster())

let activeApi: BridgeApi | undefined
let loaded = false
let pending: Promise<SpqrRoster> | undefined

function savedSlot(): string {
  if (typeof localStorage === 'undefined') {return ''}

  return localStorage.getItem(SPQR_SLOT_KEY)?.trim() ?? ''
}

export function resolveSpqrSlot(slots: string[], saved = savedSlot(), sourceSlotHint = $workflowLayout.get().sourceSlotHint): string {
  return [saved, sourceSlotHint, 'spqr-desktop', slots[0]].find(slot => Boolean(slot && slots.includes(slot))) ?? ''
}

function rememberSlot(slot: string) {
  if (typeof localStorage === 'undefined' || !slot) {return}
  localStorage.setItem(SPQR_SLOT_KEY, slot)
}

export function loadSpqrRoster(api?: BridgeApi, force = false): Promise<SpqrRoster> {
  if (!api) {return Promise.resolve($spqrRoster.get())}

  if (activeApi !== api) {
    activeApi = api
    loaded = false
    pending = undefined
    $spqrRoster.set(emptyRoster())
  }
  if (pending) {return pending}
  if (loaded && !force) {return Promise.resolve($spqrRoster.get())}

  $spqrRoster.set({ ...$spqrRoster.get(), loading: true })
  let read: Partial<SpqrRoster> = {}
  pending = (async () => {
    const status = await api.status()
    const slot = resolveSpqrSlot(status.slots)
    read = { slot, status }
    rememberSlot(slot)

    if (!status.daemonRunning || !status.scriptFound || !slot) {
      return { agents: [], error: '', loading: false, slot, status }
    }

    const result = await api.agents(slot)
    updateWorkflowLayout(layout => rehomeWorkflowOccupants(layout, slot, result.agents.map(agent => agent.id)))

    return {
      agents: result.agents.map(agent => ({ ...agent, enabled: agent.enabled && agent.status !== 'out_of_usage', slot })),
      error: '',
      loading: false,
      maxTimeoutSeconds: result.max_timeout_seconds,
      slot,
      status
    }
  })().catch(error => ({
    ...$spqrRoster.get(),
    ...read,
    agents: [],
    error: bridgeErrorText(error),
    loading: false
  })).then(value => {
    loaded = true
    $spqrRoster.set(value)

    return value
  }).finally(() => {pending = undefined})

  return pending
}

export async function setSpqrSlot(api: BridgeApi | undefined, slot: string): Promise<SpqrRoster> {
  const value = slot.trim()

  if (!value) {throw new Error('SPQR slot is required')}
  rememberSlot(value)
  if (pending) {await pending}
  loaded = false
  if (typeof window !== 'undefined') {window.dispatchEvent(new CustomEvent(SPQR_SLOT_EVENT, { detail: value }))}

  return loadSpqrRoster(api, true)
}

export function useSpqrRoster(api?: BridgeApi) {
  const roster = useStore($spqrRoster)
  const refetch = useCallback((force = false) => loadSpqrRoster(api, force), [api])

  useEffect(() => {void refetch()}, [refetch])

  return { ...roster, refetch }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key !== SPQR_SLOT_KEY || !activeApi) {return}
    loaded = false
    void loadSpqrRoster(activeApi, true)
  })
}
