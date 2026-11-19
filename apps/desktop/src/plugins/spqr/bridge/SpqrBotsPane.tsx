import { useEffect, useState } from 'react'

import { BRIDGE_BOTS_EVENT, loadBridgeBots, type BridgeBot } from './bots'
import { saveBotsFreeingTiles } from './bot-store'
import { BotsDrawer } from './BotsDrawer'
import { useSpqrRoster } from './roster'
import type { BridgeApi } from './types'

/** The Bots window without Hermes: SPQR's own bots (a base agent with standing
 *  notes and default access) — the same list the Praetorium's drawer edits. */
export function SpqrBotsPane({ api = window.spqrDesktop?.bridge }: { api?: BridgeApi }) {
  const roster = useSpqrRoster(api)
  const [bots, setBots] = useState<BridgeBot[]>(loadBridgeBots)

  useEffect(() => {
    const reload = (event?: Event) => setBots((event as CustomEvent<BridgeBot[]> | undefined)?.detail ?? loadBridgeBots())
    window.addEventListener(BRIDGE_BOTS_EVENT, reload)
    window.addEventListener('storage', reload)

    return () => {
      window.removeEventListener(BRIDGE_BOTS_EVENT, reload)
      window.removeEventListener('storage', reload)
    }
  }, [])

  const save = (next: BridgeBot[]) => {
    setBots(next)
    saveBotsFreeingTiles(next)
  }

  return (
    <div className="praetorium spqr-bots-pane">
      {!roster.agents.length && <p className="bridge-muted">{roster.loading ? 'Reading the Rubicon roster…' : 'Rubicon has no agents for this slot yet, so a bot has nothing to stand on.'}</p>}
      <BotsDrawer agents={roster.agents} bots={bots} onChange={save} slot={roster.slot} />
      <p className="bridge-muted">Put a bot on a Praetorium tile like any agent; its notes travel with every order.</p>
    </div>
  )
}
