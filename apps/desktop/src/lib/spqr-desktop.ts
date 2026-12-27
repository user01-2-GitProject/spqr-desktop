/** True in the SPQR product, false in the ordinary Hermes app. */
export function isSpqrDesktop(): boolean {
  return globalThis.window?.hermesDesktop?.deepLinkSchemes?.includes('spqr') ?? false
}
