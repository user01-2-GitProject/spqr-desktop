/**
 * Give the app its SPQR identity while preserving labels for distinct agents and services.
 *
 * Upstream interface strings live in hundreds of catalog entries across locales, so
 * rather than editing them (and fighting every upstream merge) this rewrites
 * the bundled catalog once, at startup, before the first render.
 *
 * The unambiguous source-app label "Hermes Desktop" becomes "SPQR" in every locale.
 * Unqualified "Hermes" can name the agent, so it stays untouched. The one English
 * app-only sentence below is rewritten explicitly. In the SPQR product the labels
 * that hand work to the agent and the projects sidebar are not about Hermes either.
 *
 * Identifiers, keys, paths and protocol names are never touched: this only
 * sees the human-readable values of the catalog.
 */

import { isSpqrProduct, TRANSLATIONS } from '@hermes/plugin-sdk'

const APP = 'SPQR'

export function spqrWordingEnglish(text: string): string {
  return spqrWordingAnyLocale(text).replaceAll('Quit and reopen Hermes,', 'Quit and reopen SPQR,')
}

export function spqrWordingAnyLocale(text: string): string {
  return text.replaceAll('Hermes Desktop', APP)
}

const nameSpqr = (text: string) => text.replaceAll('Hermes', APP)

type Rewrite = (text: string) => string

/** Rewrite every string (and every string a function returns) inside `node`, in place. */
export function rewriteCatalog(node: unknown, rewrite: Rewrite, seen = new WeakSet<object>()): unknown {
  if (typeof node === 'string') {
    return rewrite(node)
  }

  if (typeof node === 'function') {
    const original = node as (...args: unknown[]) => unknown

    return (...args: unknown[]) => {
      const out = original(...args)

      return typeof out === 'string' ? rewrite(out) : out
    }
  }

  if (node && typeof node === 'object' && !seen.has(node)) {
    seen.add(node)
    const record = node as Record<string, unknown>

    for (const key of Object.keys(record)) {
      const descriptor = Object.getOwnPropertyDescriptor(record, key)

      if (descriptor?.writable) {
        record[key] = rewriteCatalog(record[key], rewrite, seen)
      }
    }
  }

  return node
}

let applied = false

export function applySpqrWording(): void {
  if (applied) {return}
  applied = true

  for (const [locale, catalog] of Object.entries(TRANSLATIONS)) {
    rewriteCatalog(catalog, locale === 'en' ? spqrWordingEnglish : spqrWordingAnyLocale)

    if (isSpqrProduct()) {
      const { coding } = catalog.statusStack

      coding.agentShip = nameSpqr(coding.agentShip)
      rewriteCatalog(catalog.sidebar, nameSpqr)
      catalog.composer.newSessionPlaceholders = catalog.composer.newSessionPlaceholders.map(nameSpqr)
    }
  }
}
