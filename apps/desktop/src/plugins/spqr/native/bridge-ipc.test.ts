import { expect, test, vi } from 'vitest'

import { registerBridgeIpc } from './bridge-ipc'
import type { BridgeService } from './bridge-service'

function register(response = 1) {
  const handlers = new Map<string, (event: unknown, input?: unknown) => Promise<unknown>>()
  const dialog = { showMessageBox: vi.fn(async (..._args: unknown[]) => ({ response, checkboxChecked: false })) }
  const service = {
    agentSwitches: vi.fn(async () => ({ agents: [] })),
    setAgentSwitch: vi.fn(async (_input: unknown, confirm: (agent: string) => Promise<boolean>) => confirm('hermes'))
  }
  registerBridgeIpc(
    { handle: (channel: string, handler: never) => {handlers.set(channel, handler)} } as never,
    '/state',
    event => (event as unknown as { shell: boolean }).shell,
    { dialog, windowFor: () => null } as never,
    service as unknown as BridgeService
  )

  return { dialog, handlers, service }
}

test('only the SPQR window itself may read or change the agent switches', async () => {
  const { handlers, service } = register()

  for (const channel of ['spqr:agents:list', 'spqr:agents:set']) {
    expect(() => handlers.get(channel)!({ shell: false }, { agent: 'codex', enabled: true })).toThrow('bridge_access_denied')
  }
  expect(service.setAgentSwitch).not.toHaveBeenCalled()
  await handlers.get('spqr:agents:list')!({ shell: true })
  expect(service.agentSwitches).toHaveBeenCalledTimes(1)
})

test('the question before an agent that can not be confined is a system dialog that stays off by default', async () => {
  const yes = register(1)
  const no = register(0)

  expect(await yes.handlers.get('spqr:agents:set')!({ shell: true }, {})).toBe(true)
  expect(await no.handlers.get('spqr:agents:set')!({ shell: true }, {})).toBe(false)
  expect(yes.dialog.showMessageBox.mock.calls[0]?.[0]).toMatchObject({
    message: 'Turn on hermes?',
    detail: expect.stringMatching(/read, change and delete.*logins/s),
    buttons: ['Keep it off', 'Turn it on'],
    cancelId: 0,
    defaultId: 0
  })
})
