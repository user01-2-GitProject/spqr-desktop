import { resolveTranslations, TRANSLATIONS } from '@hermes/plugin-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { applySpqrWording, rewriteCatalog, spqrWordingAnyLocale, spqrWordingEnglish } from './wording'

const render = (text: ((name: string) => string) | string, name: string) =>
  typeof text === 'function' ? text(name) : text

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

describe('the agent the chat hands work to', () => {
  const spqrDesktop = window.spqrDesktop

  afterEach(() => {
    window.spqrDesktop = spqrDesktop
    vi.resetModules()
  })

  const agentLabels = async () => {
    vi.resetModules()
    const i18n = await import('@/i18n')
    const wording = await import('./wording')
    wording.applySpqrWording()

    return Object.values(i18n.TRANSLATIONS).map(catalog => [
      catalog.statusStack.coding.agentShip,
      ...catalog.composer.newSessionPlaceholders
    ])
  }

  it('names SPQR, not Hermes, in the projects sidebar of the SPQR product', async () => {
    window.spqrDesktop = { identity: 'spqr' } as Window['spqrDesktop']
    await agentLabels()
    const { TRANSLATIONS: catalogs } = await import('@/i18n')

    expect(catalogs.en.sidebar.projects.deleteConfirm).toBe(
      "This removes the saved project from SPQR. If its folder has no git, SPQR's own undo copy of it goes too, so changes made before now can no longer be undone. The files in the folder stay, and so do git repos and worktrees."
    )
    expect(Object.values(catalogs).filter(catalog => catalog.sidebar.projects.deleteConfirm.includes('Hermes'))).toEqual([])
  })

  it('never calls the agent Hermes in the chat, the sidebar and Review of the SPQR product', async () => {
    window.spqrDesktop = { identity: 'spqr' } as Window['spqrDesktop']
    await agentLabels()
    const { TRANSLATIONS: catalogs } = await import('@/i18n')
    const { errorLayers, errorLayerBodies } = catalogs.en.assistant.thread

    expect(errorLayers.generic).toBe("SPQR couldn't finish this reply")
    expect(errorLayerBodies.generic).toContain('while SPQR was replying')
    expect(catalogs.en.composer.placeholderStarting).toBe('Starting SPQR...')
    expect(catalogs.en.composer.commandDescs['/version']).toBe('Show Hermes Agent version')
    expect(catalogs.en.assistant.catalogInstall.requiresHermes('>=1')).toBe('Hermes >=1')
    expect(render(catalogs.en.assistant.thread.errorCodes.agent_refused.title, 'Hermes')).toBe('Hermes was not started')

    for (const { assistant, preview, prompts, sidebar, statusStack } of Object.values(catalogs)) {
      const texts = JSON.stringify([assistant, preview, prompts, sidebar, statusStack]).replace(/"\w+":/g, '')

      expect(texts).not.toMatch(/Hermes(?! (Agent|Cloud))/)
    }
  })

  it('calls chats outside every project "No project" in the SPQR product, in every locale', async () => {
    window.spqrDesktop = { identity: 'spqr' } as Window['spqrDesktop']
    await agentLabels()
    const { TRANSLATIONS: catalogs } = await import('@/i18n')

    expect(catalogs.en.sidebar.projects.home).toBe('No project')

    for (const catalog of Object.values(catalogs)) {
      expect(catalog.sidebar.projects.home).toBe(catalog.sidebar.projects.noProject)
    }
  })

  it('is SPQR in the SPQR product, in every locale', async () => {
    window.spqrDesktop = { identity: 'spqr' } as Window['spqrDesktop']
    const labels = await agentLabels()

    expect(labels[0]).toContain('Ask SPQR to open PR')
    expect(labels[0]).toContain('Give SPQR a task')
    expect(labels.flat().filter(label => label.includes('Hermes'))).toEqual([])
  })

  it('stays Hermes in the ordinary Hermes app', async () => {
    window.spqrDesktop = undefined
    const labels = await agentLabels()

    expect(labels[0]).toContain('Ask Hermes to open PR')
    expect(labels[0]).toContain('Give Hermes a task')
  })
})
