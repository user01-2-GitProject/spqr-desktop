import { atom } from 'nanostores'

import { isMainWindow } from './windows'

/**
 * This artifact is the SPQR product. Read off `window.spqrDesktop`, which the
 * preload publishes BEFORE Hermes' own desktop setup: a late Hermes-only
 * initialization failure must not be able to change how SPQR launches.
 */
export function isSpqrProduct(): boolean {
  return typeof window !== 'undefined' && window.spqrDesktop?.identity === 'spqr'
}

export function isSpqrLaunchSplashHost(): boolean {
  return isSpqrProduct() && isMainWindow()
}

/**
 * True from the SPQR launch splash's first frame until its field has fully faded
 * out. The layout tree keeps the floating windows out of the DOM while this
 * holds, so the launch really has no windows rather than windows hidden behind
 * a picture. Pane bodies stay alive in their keep-alive hosts.
 *
 * SPQR's primary window only; false everywhere else (HUD, secondary sessions,
 * peers, watch windows, plain Hermes).
 */
export const $spqrLaunchSplashOpen = atom(isSpqrLaunchSplashHost())
