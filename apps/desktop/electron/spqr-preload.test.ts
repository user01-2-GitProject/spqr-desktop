import { expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({
  addEventListener: vi.fn(),
  exposeInMainWorld: vi.fn(),
  invoke: vi.fn(async () => ({ ok: true })),
  sendSync: vi.fn((channel: string): unknown => {
    if (channel === 'hermes:translucency:support') {throw new Error('Hermes preload setup failed')}
    if (channel === 'hermes:deep-link-schemes') {return ['spqr']}
    return {}
  })
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: host.exposeInMainWorld },
  ipcRenderer: { invoke: host.invoke, sendSync: host.sendSync },
  webFrame: {},
  webUtils: {}
}))

vi.stubGlobal('addEventListener', host.addEventListener)
vi.stubGlobal('Element', class {
  constructor(readonly dataset: Record<string, string>) {}
  closest() {return this.dataset.spqrAgentSwitch ? this : null}
})

it('publishes SPQR capabilities before inherited desktop setup can fail', async () => {
  await expect(import('./preload')).rejects.toThrow('Hermes preload setup failed')

  expect(host.exposeInMainWorld.mock.calls[0]?.[0]).toBe('spqrDesktop')
  const api = host.exposeInMainWorld.mock.calls[0]![1]
  // The identity travels with the boundary published before Hermes' setup, so
  // the launch splash survives a later Hermes-only initialization failure.
  expect(api.identity).toBe('spqr')
  const note = { title: 'Note', content: 'Text' }
  const member = { slot: 'codex', agentId: 'codex' }
  const task = { slot: 'codex', agent_id: 'codex', task: 'Check it', workspace: '/tmp/work' }

  await api.memory.list()
  await api.memory.save(note)
  await api.memory.delete({ id: 'note', expectedRevision: 'revision' })
  await api.bridge.status()
  await api.bridge.setDaemonEnabled(true)
  await api.bridge.agents('codex')
  await api.bridge.forumRoomTeams()
  await api.bridge.setForumRoomTeamMember('atrium', member, true)
  await api.bridge.start(task)
  await api.bridge.startForumTask({ ...task, room_id: 'atrium' })
  await api.bridge.get({ slot: 'codex', task_id: 'task', wait_seconds: 1 })
  await api.bridge.cancel({ slot: 'codex', task_id: 'task' })
  await api.bridge.jobs()
  await api.bridge.unreadJobSlots()

  expect(host.invoke.mock.calls).toEqual([
    ['spqr:memory:list'],
    ['spqr:memory:save', note],
    ['spqr:memory:delete', { id: 'note', expectedRevision: 'revision' }],
    ['spqr:bridge:status'],
    ['spqr:bridge:set-enabled', { enabled: true }],
    ['spqr:bridge:agents', { slot: 'codex' }],
    ['spqr:bridge:forum-teams'],
    ['spqr:bridge:set-forum-team-member', { room_id: 'atrium', member, allowed: true }],
    ['spqr:bridge:start', task],
    ['spqr:bridge:start-forum-task', { ...task, room_id: 'atrium' }],
    ['spqr:bridge:get', { slot: 'codex', task_id: 'task', wait_seconds: 1 }],
    ['spqr:bridge:cancel', { slot: 'codex', task_id: 'task' }],
    ['spqr:bridge:jobs'],
    ['spqr:bridge:unread-job-slots']
  ])
})

it('switches an agent only during the user\'s own click on that switch', async () => {
  const { agentSwitches } = host.exposeInMainWorld.mock.calls[0]![1]
  const [type, listen, capture] = host.addEventListener.mock.calls[0]!
  const button = (value: string) => new (Element as unknown as new (dataset: object) => Element)({ spqrAgentSwitch: value })
  const click = (value: string, isTrusted = true) => listen({ isTrusted, target: button(value) })
  const refused = 'Only your own click on the switch can turn an agent on or off.'
  host.invoke.mockClear()

  expect([type, capture]).toEqual(['click', true])
  await expect(agentSwitches.set('codex', true)).rejects.toThrow(refused)
  click('codex:on', false)
  await expect(agentSwitches.set('codex', true)).rejects.toThrow(refused)
  click('codex:off')
  await expect(agentSwitches.set('codex', true)).rejects.toThrow(refused)
  click('claude:on')
  await expect(agentSwitches.set('codex', true)).rejects.toThrow(refused)
  click('codex:on')
  await new Promise(resolve => setTimeout(resolve))
  await expect(agentSwitches.set('codex', true)).rejects.toThrow(refused)
  expect(host.invoke).not.toHaveBeenCalled()

  click('codex:on')
  await agentSwitches.set('codex', true)
  await expect(agentSwitches.set('codex', true)).rejects.toThrow(refused)
  expect(host.invoke.mock.calls).toEqual([['spqr:agents:set', { agent: 'codex', enabled: true }]])
})
