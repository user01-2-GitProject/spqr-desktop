import { atom } from 'nanostores'

export const $spqrFloatingVisible = atom<ReadonlySet<string>>(new Set())
export const $spqrFloatingWindowIds = atom<ReadonlySet<string>>(new Set())

export const SPQR_STABLE_WINDOW_IDS = [
  'sessions',
  'spqr:rooms',
  'workspace',
  'spqr:atrium',
  'files',
  'spqr:command',
  'spqr:workflow',
  'spqr:bridge',
  'spqr:forum',
  'spqr:preview',
  'spqr:everyone',
  'hermes-bots:pane',
  'spqr:chats',
  'spqr:feynman',
  'spqr:settings'
] as const

/** Windows that open OVER the default tile rather than as a cell of it. With no
 *  saved stacking rank they sit in front of the tile windows. */
export const SPQR_OVERLAY_WINDOW_IDS: readonly string[] = ['spqr:atrium', 'spqr:preview', 'spqr:bridge', 'spqr:settings']

export const raiseSpqrWindow = (paneId: string) => window.dispatchEvent(new CustomEvent('spqr:floating-raise', { detail: paneId }))

/** A raise the user did not ask for by pointing at the window: the tree made a
 *  pane active (startup, a tab shortcut). It brings the window forward among
 *  the windows the user has already ordered, but never over an overlay window
 *  they have not touched yet — startup must not bury a window before it is seen. */
export const activateSpqrWindow = (paneId: string) => window.dispatchEvent(new CustomEvent('spqr:floating-activate', { detail: paneId }))

/** Unfold a window and raise it, for a control that must always end with the window in view. */
export const openSpqrWindow = (paneId: string) => window.dispatchEvent(new CustomEvent('spqr:floating-open', { detail: paneId }))

/** Fold every window to its title bar, or unfold them all. */
export const foldSpqrWindows = (folded: boolean) => window.dispatchEvent(new CustomEvent('spqr:floating-fold', { detail: folded }))

/** Hide every open window. Show all brings them back. */
export const hideSpqrWindows = () => window.dispatchEvent(new Event('spqr:floating-hide'))
