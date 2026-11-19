import { assignWorkflowOccupant } from '../workflow/layout'
import { updateWorkflowLayout } from '../workflow/store'

import { saveBridgeBots, type BridgeBot } from './bots'

/** Saves the SPQR bots and frees every Praetorium tile a deleted bot held, so
 *  an order can never go out silently without the bot's notes and access.
 *  Used by both the Praetorium's drawer and the Bots window. */
export function saveBotsFreeingTiles(next: BridgeBot[]): void {
  const remaining = new Set(next.map(bot => bot.id))
  updateWorkflowLayout(current => Object.values(current.positions).reduce((layout, position) =>
    position.occupant?.botId && !remaining.has(position.occupant.botId)
      ? assignWorkflowOccupant(layout, position.id, null)
      : layout, current))
  saveBridgeBots(next)
}
