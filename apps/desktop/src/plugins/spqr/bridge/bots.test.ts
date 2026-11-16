import { beforeEach, describe, expect, it } from 'vitest'

import { BRIDGE_BOTS_KEY, loadBridgeBots, normalizeBridgeBots, removeBridgeBot, saveBridgeBots, upsertBridgeBot } from './bots'

describe('SPQR bridge bot presets', () => {
  beforeEach(() => localStorage.clear())

  it('validates, adds, edits, deletes, and persists presets without touching the registry', () => {
    const bot = { id: 'scribe', name: 'Scribe', slot: 'codex', agentId: 'claude', notes: 'Keep notes concise.', defaultAccess: 'read_only' as const }
    expect(normalizeBridgeBots([bot, { ...bot, id: '', name: '' }])).toEqual([bot])
    const added = upsertBridgeBot([], bot)
    const edited = upsertBridgeBot(added, { ...bot, name: 'Senior Scribe' })
    expect(edited).toHaveLength(1)
    expect(edited[0]?.name).toBe('Senior Scribe')
    expect(saveBridgeBots(edited)).toBe(true)
    expect(localStorage.getItem(BRIDGE_BOTS_KEY)).toContain('Senior Scribe')
    expect(loadBridgeBots()).toEqual(edited)
    expect(removeBridgeBot(edited, bot.id)).toEqual([])
  })
})
