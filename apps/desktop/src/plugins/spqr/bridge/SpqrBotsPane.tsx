import { type Ref, useEffect, useState } from 'react'

import { saveBotsFreeingTiles } from './bot-store'
import { BRIDGE_BOTS_EVENT, type BridgeBot, loadBridgeBots } from './bots'
import { BotsDrawer } from './BotsDrawer'
import { useSpqrRoster } from './roster'
import type { BridgeApi } from './types'

/** The Party's recruits: SPQR's own bots (a base agent with standing notes and
 *  default access) — the same list the Praetorium's drawer edits. */
export function SpqrBotsPane({ api = window.spqrDesktop?.bridge, ref }: { api?: BridgeApi; ref?: Ref<HTMLElement> }) {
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
    <div className="spqr-recruits">
      <BotsDrawer agents={roster.agents} bots={bots} onChange={save} ref={ref} slot={roster.slot} />
    </div>
  )
}
