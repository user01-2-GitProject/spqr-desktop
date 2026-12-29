/**
 * Give the app its SPQR identity while preserving labels for distinct agents and services.
 *
 * Upstream interface strings live in hundreds of catalog entries across locales, so
 * rather than editing them (and fighting every upstream merge) this rewrites
 * the bundled catalog once, at startup, before the first render.
 *
 * The unambiguous source-app label "Hermes Desktop" becomes "SPQR" in every locale.
 * Unqualified "Hermes" can name the agent, so it stays untouched. The one English
 * app-only sentence below is rewritten explicitly. In the SPQR product the texts around
 * the chat, the sidebar and Review are not about Hermes either; the names of its own
 * products and its version stay.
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

const nameSpqr = (text: string) => text.replace(/Hermes(?! (?:Agent|Cloud))/g, APP)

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
      const { catalogInstall } = catalog.assistant
      const { requiresHermes } = catalogInstall
      const { agent_refused: refusal } = catalog.assistant.thread.errorCodes
      const { title: refusedTitle } = refusal

      for (const section of [
        catalog.assistant,
        catalog.composer,
        catalog.desktop,
        catalog.keepAwakeOffer,
        catalog.notifications,
        catalog.preview,
        catalog.promptNotices,
        catalog.prompts,
        catalog.sidebar,
        catalog.statusStack,
        catalog.tips
      ]) {
        rewriteCatalog(section, nameSpqr)
      }

      catalogInstall.requiresHermes = requiresHermes
      refusal.title = refusedTitle

      if (locale === 'en') {
        catalog.sidebar.projects.deleteConfirm =
          "This removes the saved project from SPQR. If its folder has no git, SPQR's own undo copy of it goes too, so changes made before now can no longer be undone. The files in the folder stay, and so do git repos and worktrees."
      }

      catalog.sidebar.projects.home = catalog.sidebar.projects.noProject
    }
  }
}
