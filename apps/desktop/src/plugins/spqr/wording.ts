/**
 * SPQR wording: the interface calls the app SPQR, not Hermes.
 *
 * Hermes' strings live in hundreds of catalog entries across every locale, so
 * rather than editing them (and fighting every upstream merge) this rewrites
 * the bundled catalog once, at startup, before the first render.
 *
 * Only the English catalog gets the full rewrite, because only there can we
 * tell the app's name from the Hermes agent and backend: "Hermes Cloud",
 * "Hermes Agent", "the Hermes backend/gateway/CLI", and actions on Hermes
 * itself ("Update Hermes", "Restart Hermes") keep their name, since they
 * really are about Hermes. Every other locale only gets "Hermes Desktop" ->
 * "SPQR Desktop", which is unambiguous in any language.
 *
 * Identifiers, keys, paths and protocol names are never touched: this only
 * sees the human-readable values of the catalog.
 */

import { TRANSLATIONS } from '@/i18n'

const APP = 'SPQR'

// "Hermes" followed by one of these is the Hermes product/agent, not this app.
const HERMES_THINGS =
  'Cloud|Agent|backend|backends|gateway|gateways|catalog|CLI|Python|source|installation|installations|update|updates|home|profile|profiles|server|service|background|version'

// "Hermes" preceded by one of these is an action on Hermes itself.
const HERMES_ACTIONS = 'Update|Restart|Install|Reinstall|Upgrade|Uninstall|Repair|Start|Stop'

const ENGLISH = new RegExp(
  `(?<!\\b(?:${HERMES_ACTIONS}) )\\bHermes\\b(?!['’]?s? (?:${HERMES_THINGS})\\b)(?! (?:${HERMES_THINGS})\\b)`,
  'g'
)

export function spqrWordingEnglish(text: string): string {
  // "Hermes Desktop" is always this app, even after "Restart" or before "update".
  return spqrWordingAnyLocale(text).replace(ENGLISH, APP)
}

export function spqrWordingAnyLocale(text: string): string {
  return text.replaceAll('Hermes Desktop', `${APP} Desktop`)
}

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
  }
}
