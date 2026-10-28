import { describe, expect, it } from 'vitest'

import { resolveTranslations, TRANSLATIONS } from '@/i18n'

import { applySpqrWording, rewriteCatalog, spqrWordingAnyLocale, spqrWordingEnglish } from './wording'

describe('spqrWordingEnglish', () => {
  it('renames the app', () => {
    expect(spqrWordingEnglish('About Hermes Desktop')).toBe('About SPQR')
    expect(spqrWordingEnglish('Quit and reopen Hermes, then come back here.')).toBe('Quit and reopen SPQR, then come back here.')
  })

  it('preserves an unqualified Hermes agent identity', () => {
    expect(spqrWordingEnglish('Hermes finished')).toBe('Hermes finished')
    expect(spqrWordingEnglish('Hermes is waiting for your response.')).toBe('Hermes is waiting for your response.')
  })

  it('keeps Hermes where the text is about Hermes itself', () => {
    for (const text of [
      'Managed by Hermes Cloud',
      'Hermes Agent not installed yet',
      'Your Hermes backend is older than this desktop build',
      "Hermes' background service is out of step",
      'Update Hermes',
      'Restart Hermes',
      'In the Hermes catalog',
      'every Hermes gateway it can reach'
    ]) {
      expect(spqrWordingEnglish(text)).toBe(text)
    }
  })

  it('leaves words that only contain Hermes alone', () => {
    expect(spqrWordingEnglish('HermesPlugin and hermes-home')).toBe('HermesPlugin and hermes-home')
  })
})

describe('spqrWordingAnyLocale', () => {
  it('only renames the product name', () => {
    expect(spqrWordingAnyLocale('Über Hermes Desktop')).toBe('Über SPQR')
    expect(spqrWordingAnyLocale('Hermes wartet')).toBe('Hermes wartet')
  })
})

describe('rewriteCatalog', () => {
  it('rewrites nested strings and the strings functions return, nothing else', () => {
    const catalog = {
      a: 'About Hermes Desktop',
      nested: { b: (name: string) => `About Hermes Desktop can use ${name}` },
      n: 3,
      list: ['Hermes Desktop']
    }

    rewriteCatalog(catalog, spqrWordingEnglish)

    expect(catalog.a).toBe('About SPQR')
    expect(catalog.nested.b('Gmail')).toBe('About SPQR can use Gmail')
    expect(catalog.n).toBe(3)
    expect(catalog.list).toEqual(['SPQR'])
  })
})

describe('applySpqrWording', () => {
  it('reaches the live catalog the app reads, once', () => {
    applySpqrWording()
    applySpqrWording()

    const flat = JSON.stringify(TRANSLATIONS.en)

    expect(flat).toContain('About SPQR')
    expect(flat).not.toContain('Hermes Desktop')
    expect(JSON.stringify(resolveTranslations('en'))).toContain('About SPQR')
    expect(flat).toContain('Hermes Cloud')
  })
})
