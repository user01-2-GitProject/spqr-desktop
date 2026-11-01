// @vitest-environment jsdom

import { host } from '@hermes/plugin-sdk'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import plugin from './plugin'

vi.mock('./numerals', () => ({ startRomanNumerals: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function registerPlugin() {
  const contributions: Array<{ area: string; data?: unknown; id: string; render?: () => React.ReactNode }> = []

  const ctx = {
    i18n: {
      onLocaleChange: vi.fn(),
      register: vi.fn(),
      t: (key: string) => key === 'title' ? 'Library of Alexandria' : key
    },
    register: (contribution: (typeof contributions)[number]) => {
      contributions.push(contribution)

      return () => undefined
    },
    registerSettingsPage: vi.fn()
  }

  plugin.register(ctx as never)

  return contributions
}

describe('SPQR functional navigation', () => {
  it('registers only the two finished panes', () => {
    const panes = registerPlugin().filter(contribution => contribution.area === 'panes')

    expect(panes.map(pane => pane.id)).toEqual(['command', 'commons', 'workflow', 'chats'])
    expect(panes.map(pane => pane.data)).toMatchObject([
      { dock: { enforce: true, pane: 'sessions', pos: 'center' } },
      { dock: { pane: 'hermes-bots:pane', pos: 'bottom' } },
      { dock: { enforce: true, pane: 'sessions', pos: 'center' } },
      { dock: { enforce: true, pane: 'files', pos: 'right' } }
    ])
  })

  it('uses one functional titlebar and restores only finished panes', () => {
    const navigate = vi.spyOn(host, 'navigate')
    const revealPane = vi.spyOn(host, 'revealPane')
    const titlebar = registerPlugin().find(contribution => contribution.id === 'titlebar')

    render(titlebar?.render?.())

    expect(screen.queryByRole('button', { name: 'Home' })).toBeNull()
    expect(screen.getByText('SPQR').tagName).toBe('SPAN')

    fireEvent.click(screen.getByRole('button', { name: 'Forum' }))
    fireEvent.click(screen.getByRole('button', { name: 'Workflow' }))
    fireEvent.click(screen.getByRole('button', { name: 'Library of Alexandria' }))
    fireEvent.click(screen.getByRole('button', { name: 'Panels' }))

    expect(navigate).toHaveBeenNthCalledWith(1, '/bridge')
    expect(navigate).toHaveBeenNthCalledWith(2, '/bridge-console')
    expect(navigate).toHaveBeenNthCalledWith(3, '/shared-memory')
    expect(revealPane).toHaveBeenCalledWith('spqr:command')
    expect(revealPane).toHaveBeenCalledWith('spqr:commons')
    expect(revealPane).toHaveBeenCalledWith('spqr:workflow')
    expect(revealPane).toHaveBeenCalledWith('spqr:chats')
    expect(revealPane).not.toHaveBeenCalledWith('spqr:upper')
    expect(revealPane).not.toHaveBeenCalledWith('spqr:lower')
  })
})
