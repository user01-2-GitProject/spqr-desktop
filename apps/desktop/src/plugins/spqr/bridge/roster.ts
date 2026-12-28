import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { useCallback, useEffect } from 'react'

import { rehomeWorkflowOccupants } from '../workflow/layout'
import { $workflowLayout, updateWorkflowLayout } from '../workflow/store'

import type { BridgeAgent, BridgeApi, BridgeStatus } from './types'

export const SPQR_SLOT_KEY = 'spqr:slot:v1'
export const SPQR_SLOT_EVENT = 'spqr:slot-change'

const TOKEN_REFUSED = /unauthenticated|authentication required|expired (token|credential)|(token|credential) expired/i

/** What the user can read and act on, from an error of the Rubicon IPC. */
export function bridgeErrorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)

  return TOKEN_REFUSED.test(text)
    ? 'Rubicon does not accept the token of this slot. It may have expired or been replaced, so the slot needs a new token.'
    : text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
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
      agents: result.agents.map(agent => ({ ...agent, slot })),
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
