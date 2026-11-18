import { loadSpqrRoster, useSpqrRoster } from '../bridge/roster'
import type { BridgeApi } from '../bridge/types'
import type { WorkflowOccupant } from './layout'

export interface DiscoveredOccupant extends WorkflowOccupant {
  enabled: boolean
}

export interface WorkflowDiscovery {
  occupants: DiscoveredOccupant[]
  slotErrors: Record<string, string>
}

export async function discoverWorkflowOccupants(api?: BridgeApi): Promise<WorkflowDiscovery> {
  if (!api) {return { occupants: [], slotErrors: {} }}
  const roster = await loadSpqrRoster(api)

  return {
    occupants: roster.agents.map(agent => ({ slot: agent.slot, agentId: agent.id, enabled: agent.enabled })),
    slotErrors: roster.error && roster.slot ? { [roster.slot]: roster.error } : {}
  }
}

export function useWorkflowDiscovery(api?: BridgeApi) {
  const roster = useSpqrRoster(api)

  return {
    data: {
      occupants: roster.agents.map(agent => ({ slot: agent.slot, agentId: agent.id, enabled: agent.enabled })),
      slotErrors: roster.error && roster.slot ? { [roster.slot]: roster.error } : {}
    },
    error: roster.error,
    refetch: () => roster.refetch(true)
  }
}
