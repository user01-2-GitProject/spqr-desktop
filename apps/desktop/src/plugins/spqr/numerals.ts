/**
 * SPQR writes every number in the interface as a Roman numeral.
 *
 * Hermes formats numbers in hundreds of places (i18n strings, badges,
 * counters, ages), so instead of patching each one this rewrites the
 * rendered text: standalone whole numbers in interface text become
 * numerals while the SPQR skin is active, and switch back when it isn't.
 *
 * Content is never touched: the chat transcript, code, editors, the
 * terminal, inputs, and anything marked `data-spqr-arabic` keep their
 * digits, because rewriting those would change what the user reads,
 * copies or sends. Versions (v0.22.2), decimals (1.5), times (16:30),
 * ids (abc123) and numbers above MMMCMXCIX stay as they are.
 */

import { roman } from './bridge/roman'

const KEEP_SELECTOR = [
  '[data-slot="aui_thread-viewport"]',
  '[data-slot="aui_user-message-root"]',
  '[data-slot="aui_assistant-message-root"]',
  '[data-slot="aui_system-message-root"]',
  '[data-slot="subagent-transcript"]',
  '[data-slot="code-card"]',
  '[data-slot="composer-rich-input"]',
  '[data-spqr-arabic]',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  'pre',
  'code',
  'kbd',
  'samp',
  'textarea',
  'input',
  'script',
  'style',
  '.xterm',
  '.monaco-editor',
  '.cm-editor',
  '.shiki'
].join(',')

// A whole number standing on its own: not glued to letters/digits/ids on the
// left, and not the start of a decimal, time, range, path or longer number.
// Trailing unit letters are fine ("52m", "3d", "45%").
const NUMBER = /(?<![\p{L}\p{N}_.,:/\\#@$+-])(\d{1,4})(?![\p{N}]|[.,:/\\-]\p{N})/gu

export function romanizeText(text: string): string {
  return text.replace(NUMBER, (match, digits: string) => {
    const n = Number(digits)

    // Leading zeros ("007", "09:") read as codes or clock parts; keep them.
    if (digits.length > 1 && digits.startsWith('0')) {return match}

    return n <= 3999 ? roman(n) : match
  })
}

interface Entry {
  original: string
  shown: string
}

/** Start rewriting; returns a disposer that restores every number it changed. */
export function startRomanNumerals(isActive: () => boolean): () => void {
  const touched = new Map<Text, Entry>()
  let active = false

  const kept = (node: Text) => Boolean(node.parentElement?.closest(KEEP_SELECTOR))

  const convert = (node: Text) => {
    const entry = touched.get(node)
    const current = node.nodeValue ?? ''

    // React (or anything else) wrote new text since we converted: that is the new original.
    const original = entry && current === entry.shown ? entry.original : current

    if (kept(node)) {return}

    const shown = romanizeText(original)

    if (shown === original) {
      touched.delete(node)

      return
    }

    touched.set(node, { original, shown })

    if (current !== shown) {node.nodeValue = shown}
  }

  const walk = (root: Node) => {
    if (root.nodeType === Node.TEXT_NODE) {
      convert(root as Text)

      return
    }

    if (root instanceof Element && root.closest(KEEP_SELECTOR)) {return}

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {convert(node as Text)}
  }

  const restore = () => {
    for (const [node, entry] of touched) {
      if (node.nodeValue === entry.shown) {node.nodeValue = entry.original}
    }

    touched.clear()
  }

  const observer = new MutationObserver(records => {
    if (!active) {return}

    for (const record of records) {
      if (record.type === 'characterData') {
        convert(record.target as Text)
      } else {
        record.addedNodes.forEach(walk)
      }
    }
  })

  const sync = () => {
    const next = isActive()

    if (next === active) {return}

    active = next

    if (active) {
      walk(document.body)
      observer.observe(document.body, { characterData: true, childList: true, subtree: true })
    } else {
      observer.disconnect()
      restore()
    }
  }

  // The skin is painted as <html data-hermes-theme>; follow it.
  const themeObserver = new MutationObserver(sync)
  themeObserver.observe(document.documentElement, { attributeFilter: ['data-hermes-theme'], attributes: true })
  sync()

  return () => {
    themeObserver.disconnect()
    observer.disconnect()
    restore()
  }
}
