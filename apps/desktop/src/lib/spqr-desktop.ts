/** True in the SPQR product, false in the ordinary Hermes app. */
export function isSpqrDesktop(): boolean {
  return globalThis.window?.hermesDesktop?.deepLinkSchemes?.includes('spqr') ?? false
}

/** What the app calls the agent where a text is not in the catalog. */
export const agentName = () => (isSpqrDesktop() ? 'SPQR' : 'Hermes')

/** Settings pages about a Hermes install or account, which SPQR does not have. */
export const HERMES_ONLY_SETTINGS: ReadonlySet<string> = new Set(['about', 'billing'])
