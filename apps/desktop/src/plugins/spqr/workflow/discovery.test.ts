import { expect, test, vi } from 'vitest'

import type { BridgeApi } from '../bridge/types'
import { discoverWorkflowOccupants } from './discovery'

test('keeps healthy agents when one provider fails', async () => {
  const api = {
    status: vi.fn(async () => ({ slots: ['healthy', 'offline'] })),
    agents: vi.fn(async (slot: string) => {
      if (slot === 'offline') {throw new Error('not reachable')}

      return { agents: [{ id: 'codex', enabled: true }] }
    })
  } as unknown as BridgeApi

  await expect(discoverWorkflowOccupants(api)).resolves.toEqual({
    occupants: [{ slot: 'healthy', agentId: 'codex', enabled: true }],
    slotErrors: { offline: 'not reachable' }
  })
})
