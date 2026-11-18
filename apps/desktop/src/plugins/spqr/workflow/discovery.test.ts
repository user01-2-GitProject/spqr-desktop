import { expect, test, vi } from 'vitest'

import type { BridgeApi } from '../bridge/types'
import { discoverWorkflowOccupants } from './discovery'

test('discovers agents once through the selected SPQR slot', async () => {
  const api = {
    status: vi.fn(async () => ({ configDir: '', repo: '', daemonRunning: true, scriptFound: true, slots: ['healthy', 'offline'] })),
    agents: vi.fn(async (slot: string) => {
      return { agents: [{ id: 'codex', enabled: true }] }
    })
  } as unknown as BridgeApi

  await expect(discoverWorkflowOccupants(api)).resolves.toEqual({
    occupants: [{ slot: 'healthy', agentId: 'codex', enabled: true }],
    slotErrors: {}
  })
  expect(api.agents).toHaveBeenCalledTimes(1)
  expect(api.agents).toHaveBeenCalledWith('healthy')
})
