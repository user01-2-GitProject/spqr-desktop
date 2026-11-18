import { atom } from 'nanostores'

export const BRIDGE_BOTS_KEY = 'spqr-bridge:bots:v1'
export const BRIDGE_BOTS_EVENT = 'spqr-bridge:bots-change'
export const $bridgeBotCreateRequested = atom(false)

export function requestBridgeBotCreation() {
  $bridgeBotCreateRequested.set(true)
}

export interface BridgeBot {
  defaultAccess: 'read_only' | 'write'
  id: string
  name: string
  notes: string
  slot: string
  agentId: string
}

export function normalizeBridgeBots(value: unknown): BridgeBot[] {
  if (!Array.isArray(value)) {return []}

  return value.flatMap((item): BridgeBot[] => {
    if (!item || typeof item !== 'object') {return []}
    const bot = item as Partial<BridgeBot>
    if (![bot.id, bot.name, bot.slot, bot.agentId].every(value => typeof value === 'string' && value.trim())) {return []}
    return [{
      id: bot.id!.trim(),
      name: bot.name!.trim(),
      slot: bot.slot!.trim(),
      agentId: bot.agentId!.trim(),
      notes: typeof bot.notes === 'string' ? bot.notes : '',
      defaultAccess: bot.defaultAccess === 'write' ? 'write' : 'read_only'
    }]
  })
}

export function upsertBridgeBot(bots: BridgeBot[], bot: BridgeBot): BridgeBot[] {
  return [...bots.filter(item => item.id !== bot.id), { ...bot }]
}

export function removeBridgeBot(bots: BridgeBot[], id: string): BridgeBot[] {
  return bots.filter(bot => bot.id !== id)
}

export function loadBridgeBots(): BridgeBot[] {
  try {return normalizeBridgeBots(JSON.parse(localStorage.getItem(BRIDGE_BOTS_KEY) || '[]'))}
  catch {return []}
}

export function saveBridgeBots(bots: BridgeBot[]): boolean {
  try {
    const normalized = normalizeBridgeBots(bots)
    localStorage.setItem(BRIDGE_BOTS_KEY, JSON.stringify(normalized))
    if (typeof window !== 'undefined') {window.dispatchEvent(new CustomEvent(BRIDGE_BOTS_EVENT, { detail: normalized }))}
    return true
  }
  catch {return false}
}
