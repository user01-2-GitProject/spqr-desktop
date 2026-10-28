import { useCallback, useEffect, useState } from 'react'

import type { BridgeApi } from '../bridge/types'
import type { WorkflowOccupant } from './layout'

export interface DiscoveredOccupant extends WorkflowOccupant {
  enabled: boolean
}

export interface WorkflowDiscovery {
  occupants: DiscoveredOccupant[]
  slotErrors: Record<string, string>
}

const cache = new WeakMap<BridgeApi, { at: number; value: WorkflowDiscovery }>()
const pending = new WeakMap<BridgeApi, Promise<WorkflowDiscovery>>()

export async function discoverWorkflowOccupants(api?: BridgeApi): Promise<WorkflowDiscovery> {
  if (!api) {return { occupants: [], slotErrors: {} }}
  const status = await api.status()
  const settled = await Promise.allSettled(status.slots.map(async slot => ({ slot, agents: (await api.agents(slot)).agents })))
  const occupants: DiscoveredOccupant[] = []
  const slotErrors: Record<string, string> = {}

  settled.forEach((result, index) => {
    const slot = status.slots[index]!

    if (result.status === 'rejected') {
      slotErrors[slot] = result.reason instanceof Error ? result.reason.message : String(result.reason)

      return
    }

    occupants.push(...result.value.agents.map(agent => ({ slot, agentId: agent.id, enabled: agent.enabled })))
  })

  return { occupants, slotErrors }
}

export function useWorkflowDiscovery(api?: BridgeApi) {
  const [data, setData] = useState<WorkflowDiscovery | undefined>(() => api ? cache.get(api)?.value : undefined)
  const [error, setError] = useState('')
  const refetch = useCallback(async () => {
    if (!api) {return undefined}
    let request = pending.get(api)

    if (!request) {
      request = discoverWorkflowOccupants(api).finally(() => pending.delete(api))
      pending.set(api, request)
    }

    try {
      const value = await request
      cache.set(api, { at: Date.now(), value })
      setData(value)
      setError('')

      return value
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))

      return undefined
    }
  }, [api])

  useEffect(() => {
    if (!api) {return}
    const saved = cache.get(api)

    if (!saved || Date.now() - saved.at >= 15_000) {void refetch()}
  }, [api, refetch])

  return { data, error, refetch }
}
