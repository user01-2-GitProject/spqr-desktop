import { atom, computed } from 'nanostores'

import { isSpqrDesktop } from '@/lib/spqr-desktop'

// SPQR runs on its own engine, with Hermes as one optional agent. Screens that only
// work with Hermes stay hidden (or inactive) until a Hermes backend is connected.
// The SPQR engine marks its status answers with `engine: "spqr"`; anything else is Hermes.
// Starts false so Hermes-only screens never flash on before the first status arrives.
export const $hermesConnected = atom(false)

/** False only in the SPQR app on its own engine, whose controls for Hermes-only
 *  features (profiles, archive, unread marks) would do nothing. */
export const $hermesFeatures = computed($hermesConnected, connected => connected || !isSpqrDesktop())

export function noteBackendStatus(status: unknown) {
  const engine = (status as { engine?: unknown } | null)?.engine
  const connected = engine !== 'spqr'

  if ($hermesConnected.get() !== connected) {
    $hermesConnected.set(connected)
  }
}

// Sidebar entries that need Hermes: its skills and tools, its messaging gateways,
// its artifacts store and its scheduler.
export const HERMES_ONLY_NAV = new Set(['capabilities', 'messaging', 'artifacts', 'cron'])
