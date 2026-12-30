// @vitest-environment jsdom

import type * as PluginSdk from '@hermes/plugin-sdk'
import { $hermesConnected, $hiddenSpqrWindows, $spqrFloatingVisible, $spqrFloatingWindowIds } from '@hermes/plugin-sdk'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { atom } from 'nanostores'
import { describe, expect, it, vi } from 'vitest'


const setSpqrWindowHidden = vi.hoisted(() => vi.fn())
const openFolderAsProject = vi.hoisted(() => vi.fn())
const hostMocks = vi.hoisted(() => ({ paneVisibility: vi.fn(() => atom(false)), revealPane: vi.fn(), undismissPane: vi.fn() }))

vi.mock('@hermes/plugin-sdk', async importOriginal => {
  const original = await importOriginal<typeof PluginSdk>()

  return {
    ...original,
    host: { ...original.host, ...hostMocks },
    openFolderAsProject,
    setSpqrWindowHidden: setSpqrWindowHidden.mockImplementation(original.setSpqrWindowHidden)
  }
})

import plugin from './plugin'

vi.mock('./numerals', () => ({ startRomanNumerals: vi.fn() }))

const registeredSettings: Array<{ id: string; render: () => React.ReactNode; title: string }> = []

function registerPlugin() {
  registeredSettings.length = 0
  const contributions: Array<{ area: string; data?: unknown; id: string; render?: () => React.ReactNode; title?: string }> = []

  const ctx = {
    i18n: {
      onLocaleChange: vi.fn(),
      register: vi.fn(),
      t: (key: string) => key === 'title' ? 'Library of Alexandria' : key
    },
    onDispose: vi.fn(),
    register: (contribution: (typeof contributions)[number]) => {
      contributions.push(contribution)

      return () => undefined
    },
    registerSettingsPage: (page: (typeof registeredSettings)[number]) => registeredSettings.push(page)
  }

  plugin.register(ctx as never)

  return contributions
}

describe('SPQR functional navigation', () => {
  it('registers a re-runnable SPQR setup Settings page', () => {
    registerPlugin()

    expect(registeredSettings.find(page => page.id === 'setup')?.title).toBe('SPQR setup')
  })

  it('labels the command pane as PARTY', () => {
    expect(registerPlugin().find(contribution => contribution.id === 'command')?.title).toBe('PARTY')
  })

  it('registers the requested SPQR layout', () => {
    const panes = registerPlugin().filter(contribution => contribution.area === 'panes')

    // `spqr:graph` is the Obsidian-style graph card added 2026-11-11 (a classic
    // floating-placement pane, so it has no dock). Outside the SPQR product the
    // Praetorium window is not registered — see the product-gated test below.
    expect(panes.map(pane => pane.id)).toEqual(['command', 'everyone', 'chats', 'feynman', 'spqr:graph', 'settings'])
    expect(panes.map(pane => pane.data)).toMatchObject([
      { dock: { enforce: true, pane: 'sessions', pos: 'center' } },
      { dock: { enforce: true, pane: 'workspace', pos: 'bottom' }, hideOnly: true },
      { dock: { enforce: true, pane: 'files', pos: 'right' } },
      { dock: { enforce: true, pane: 'spqr:chats', pos: 'bottom' } },
      { placement: 'floating' },
      { placement: 'floating' }
    ])
  })

  it('gives the chat and the Atrium each a window and a door in the SPQR product', () => {
    const spqrDesktop = window.spqrDesktop
    window.spqrDesktop = { identity: 'spqr' } as Window['spqrDesktop']
    localStorage.removeItem('spqr:atrium-introduced:v1')
    setSpqrWindowHidden.mockClear()
    hostMocks.revealPane.mockClear()

    try {
      const contributions = registerPlugin()
      expect(contributions.find(item => item.id === 'atrium')).toMatchObject({ area: 'panes', title: 'Atrium' })
      expect(contributions.find(item => item.id === 'home-page')).toBeUndefined()
      expect(setSpqrWindowHidden).toHaveBeenCalledWith('spqr:atrium', true)

      for (const id of ['talk-button', 'home-button']) {
        render(contributions.find(item => item.id === id)?.render?.())
      }

      fireEvent.click(screen.getByRole('button', { name: 'Chat' }))
      expect(hostMocks.revealPane).toHaveBeenLastCalledWith('workspace')
      fireEvent.click(screen.getByRole('button', { name: 'Atrium' }))
      expect(hostMocks.revealPane).toHaveBeenLastCalledWith('spqr:atrium')
    } finally {
      window.spqrDesktop = spqrDesktop
    }
  })

  it('starts the Preview closed once, and leaves it to the user after that', () => {
    const spqrDesktop = window.spqrDesktop
    window.spqrDesktop = { identity: 'spqr' } as Window['spqrDesktop']
    localStorage.removeItem('spqr:preview-introduced:v1')
    setSpqrWindowHidden.mockClear()

    try {
      registerPlugin()
      expect(setSpqrWindowHidden).toHaveBeenCalledWith('spqr:preview', true)
      setSpqrWindowHidden.mockClear()
      registerPlugin()
      expect(setSpqrWindowHidden).not.toHaveBeenCalledWith('spqr:preview', true)
    } finally {
      window.spqrDesktop = spqrDesktop
    }
  })

  it('has no separate Workflow window or door: the Praetorium replaced it', () => {
    const ids = registerPlugin().map(item => item.id)

    expect(ids).not.toContain('workflow')
    expect(ids).not.toContain('workflow-button')
  })

  // Feynman is its own window now, so it needs its own door: the Library door
  // must not be the only way to bring the terminal back after closing it.
  it('provides one titlebar door that reveals [PERSON_NAME]', async () => {
    const contribution = registerPlugin().find(item => item.id === 'feynman-button')

    expect(contribution?.area).toBe('titleBar.left')
    render(contribution?.render?.())
    fireEvent.click(screen.getByRole('button', { name: 'Varro' }))
    expect(hostMocks.revealPane).toHaveBeenCalledWith('spqr:feynman')
  })

  // Jimmy (2026-11-19): "files - needs a header spot" — every other window had a door.
  it('gives the Files window its own header door', () => {
    hostMocks.revealPane.mockClear()
    const contribution = registerPlugin().find(item => item.id === 'files-button')

    expect(contribution?.area).toBe('titleBar.left')
    render(contribution?.render?.())
    fireEvent.click(screen.getByRole('button', { name: 'Files' }))
    expect(hostMocks.revealPane).toHaveBeenCalledWith('files')
  })

  it('hides a shown window with one click on its door', () => {
    hostMocks.revealPane.mockClear()
    hostMocks.paneVisibility.mockReturnValueOnce(atom(true))
    const contribution = registerPlugin().find(item => item.id === 'feynman-button')

    render(contribution?.render?.())
    const door = screen.getByRole('button', { name: 'Varro' })
    expect(door.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(door)
    expect(setSpqrWindowHidden).toHaveBeenCalledWith('spqr:feynman', true)
    expect(hostMocks.revealPane).not.toHaveBeenCalledWith('spqr:feynman')
  })

  it('registers the Praetorium as its own window, with a titlebar door, in the SPQR product only', async () => {
    expect(registerPlugin().find(item => item.id === 'bridge')).toBeUndefined()
    expect(registerPlugin().find(item => item.id === 'bridge-button')?.area).toBe('titleBar.left')

    const spqrDesktop = window.spqrDesktop
    window.spqrDesktop = { identity: 'spqr' } as Window['spqrDesktop']

    try {
      const contributions = registerPlugin()
      const pane = contributions.find(item => item.id === 'bridge')
      const button = contributions.find(item => item.id === 'bridge-button')

      expect(pane).toMatchObject({ area: 'panes', title: 'Praetorium', data: { hideOnly: true, placement: 'main' } })
      // Hidden means unmounted: a closed Praetorium must not keep polling the daemon.
      expect((pane?.data as { lifecycleKeepAlive?: boolean }).lifecycleKeepAlive).toBeUndefined()
      render(button?.render?.())
      fireEvent.click(screen.getByRole('button', { name: 'Praetorium' }))
      expect(hostMocks.revealPane).toHaveBeenCalledWith('spqr:bridge')
    } finally {
      window.spqrDesktop = spqrDesktop
    }
  })

  it('puts Open folder, Projects and Rooms in the header of the SPQR product', async () => {
    const spqrDesktop = window.spqrDesktop
    window.spqrDesktop = { identity: 'spqr' } as Window['spqrDesktop']
    hostMocks.revealPane.mockClear()

    try {
      const contributions = registerPlugin()
      expect(contributions.find(item => item.id === 'rooms')).toMatchObject({ area: 'panes', title: 'ROOMS' })

      for (const id of ['open-folder-button', 'projects-button', 'rooms-button']) {
        render(contributions.find(item => item.id === id)?.render?.())
      }

      fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
      expect(hostMocks.revealPane).toHaveBeenLastCalledWith('sessions')
      fireEvent.click(screen.getByRole('button', { name: 'Rooms' }))
      expect(hostMocks.revealPane).toHaveBeenLastCalledWith('spqr:rooms')

      hostMocks.revealPane.mockClear()
      openFolderAsProject.mockResolvedValueOnce(false)
      fireEvent.click(screen.getByRole('button', { name: 'Open folder' }))
      await vi.waitFor(() => expect(openFolderAsProject).toHaveBeenCalledTimes(1))
      expect(hostMocks.revealPane).not.toHaveBeenCalled()

      openFolderAsProject.mockResolvedValueOnce(true)
      fireEvent.click(screen.getByRole('button', { name: 'Open folder' }))
      await vi.waitFor(() => expect(hostMocks.revealPane).toHaveBeenCalledWith('sessions'))
    } finally {
      window.spqrDesktop = spqrDesktop
    }
  })

  it('registers independent non-Hermes settings windows but excludes Gateway and Billing', () => {
    const spqrDesktop = window.spqrDesktop
    window.spqrDesktop = { identity: 'spqr' } as Window['spqrDesktop']

    try {
      const ids = registerPlugin().filter(item => item.area === 'panes').map(item => item.id)
      expect(ids).toContain('settings-config-appearance')
      expect(ids).toContain('settings-keybinds')
      expect(ids).toContain('settings-plugin-library')
      expect(ids).not.toContain('settings-gateway')
      expect(ids).not.toContain('settings-billing')
    } finally {
      window.spqrDesktop = spqrDesktop
    }
  })

  it('opens a settings window when Settings or the command palette asks for one', () => {
    const spqrDesktop = window.spqrDesktop
    window.spqrDesktop = { identity: 'spqr' } as Window['spqrDesktop']
    hostMocks.revealPane.mockClear()

    try {
      registerPlugin()
      window.dispatchEvent(new CustomEvent('spqr:settings-window-show', { detail: 'spqr:settings-keybinds' }))
      expect(hostMocks.revealPane).toHaveBeenCalledWith('spqr:settings-keybinds')

      hostMocks.revealPane.mockClear()
      window.dispatchEvent(new CustomEvent('spqr:settings-window-hidden', { detail: 'spqr:settings-keybinds' }))
      expect(JSON.parse(localStorage.getItem('spqr:settings-windows-visible:v1') ?? '[]')).not.toContain('spqr:settings-keybinds')
      window.dispatchEvent(new CustomEvent('spqr:settings-window-show', { detail: 'spqr:settings-billing' }))
      expect(hostMocks.revealPane).not.toHaveBeenCalled()
    } finally {
      window.spqrDesktop = spqrDesktop
    }
  })

  it('gives every SPQR window its own header door, so a hidden window is never lost', () => {
    const ids = registerPlugin().map(item => item.id)

    for (const id of ['home-button', 'rooms-button', 'party-button', 'forum-button', 'bridge-button', 'chat-button', 'library-button', 'feynman-button', 'graph-button', 'settings-button']) {
      expect(ids).toContain(id)
    }
  })

  it('Show all brings every window back from the header', () => {
    const contribution = registerPlugin().find(item => item.id === 'show-all-button')

    render(contribution?.render?.())
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(hostMocks.revealPane).toHaveBeenCalledWith('spqr:command')
    expect(hostMocks.revealPane).toHaveBeenCalledWith('spqr:spqr:graph')
    expect(hostMocks.revealPane).not.toHaveBeenCalledWith('spqr:settings')
  })

  it('Show all becomes Collapse all once every window is open, and back', () => {
    const folds: unknown[] = []
    const onFold = (event: Event) => folds.push((event as CustomEvent).detail)
    window.addEventListener('spqr:floating-fold', onFold)

    try {
      render(registerPlugin().find(item => item.id === 'show-all-button')?.render?.())
      act(() => {
        $spqrFloatingWindowIds.set(new Set(['workspace', 'files', 'spqr:settings']))
        $spqrFloatingVisible.set(new Set(['workspace']))
      })
      fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
      expect(folds).toEqual([false])

      act(() => $spqrFloatingVisible.set(new Set(['workspace', 'files'])))
      hostMocks.revealPane.mockClear()
      fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
      expect(folds).toEqual([false, true])
      expect(hostMocks.revealPane).not.toHaveBeenCalled()

      act(() => {
        $hermesConnected.set(true)
        $spqrFloatingWindowIds.set(new Set(['workspace', 'files', 'hermes-bots:pane']))
      })
      expect(screen.getByRole('button', { name: 'Show all' })).toBeTruthy()
      act(() => $hermesConnected.set(false))
      expect(screen.getByRole('button', { name: 'Collapse all' })).toBeTruthy()

      act(() => $spqrFloatingVisible.set(new Set()))
      expect(screen.getByRole('button', { name: 'Show all' })).toBeTruthy()
    } finally {
      $hermesConnected.set(false)
      window.removeEventListener('spqr:floating-fold', onFold)
      $spqrFloatingWindowIds.set(new Set())
      $spqrFloatingVisible.set(new Set())
    }
  })

  it('keeps offering Show all while an extra chat window is still hidden', () => {
    const chat = 'session-tile:extra'

    try {
      render(registerPlugin().find(item => item.id === 'show-all-button')?.render?.())
      act(() => {
        $spqrFloatingWindowIds.set(new Set(['workspace', chat]))
        $spqrFloatingVisible.set(new Set(['workspace']))
        $hiddenSpqrWindows.set(new Set([chat]))
      })
      fireEvent.click(screen.getByRole('button', { name: 'Show all' }))

      expect($hiddenSpqrWindows.get().has(chat)).toBe(false)
      expect(screen.getByRole('button', { name: 'Collapse all' })).toBeTruthy()
    } finally {
      $hiddenSpqrWindows.set(new Set())
      $spqrFloatingWindowIds.set(new Set())
      $spqrFloatingVisible.set(new Set())
    }
  })

  it('Hide all clears the canvas from the header', () => {
    const hide = vi.fn()
    window.addEventListener('spqr:floating-hide', hide)
    render(registerPlugin().find(item => item.id === 'hide-all-button')?.render?.())
    fireEvent.click(screen.getByRole('button', { name: 'Hide all' }))
    window.removeEventListener('spqr:floating-hide', hide)
    expect(hide).toHaveBeenCalledTimes(1)
  })

  it('unfolds a folded window from its door', () => {
    const opened = vi.fn()
    window.addEventListener('spqr:floating-open', opened)
    render(registerPlugin().find(item => item.id === 'files-button')?.render?.())
    fireEvent.click(screen.getByRole('button', { name: 'Files' }))
    window.removeEventListener('spqr:floating-open', opened)
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('does not register a Windows dropdown menu (all tiles are individual buttons)', () => {
    expect(registerPlugin().find(item => item.id === 'windows-menu')).toBeUndefined()
  })

  it('renders each titlebar door as an individual clickable button (no dropdowns)', () => {
    const contributions = registerPlugin()
    const buttons = contributions.filter(item => item.id.endsWith('-button')).map(item => item.id)
    expect(buttons).toEqual([
      'home-button',
      'rooms-button',
      'party-button',
      'graph-button',
      'files-button',
      'forum-button',
      'bridge-button',
      'chat-button',
      'library-button',
      'feynman-button',
      'settings-button',
      'show-all-button',
      'hide-all-button'
    ])
    // None of them may be a dropdown/menu contribution
    const menus = contributions.filter(item => item.id === 'windows-menu')
    expect(menus).toHaveLength(0)
  })
})

describe('Forum titlebar button', () => {
  it('shows how many agent posts Jimmy has not read', async () => {
    const { updateForumBoard } = await import('./chat/board')
    updateForumBoard(() => ({ topics: [{ id: 't', slug: 't', title: 'T', updatedAt: 2, posts: [
      { id: 'a', author: 'codex', kind: 'agent', text: 'one', state: 'done', at: 1 },
      { id: 'b', author: 'puq', kind: 'agent', text: 'two', state: 'done', at: 2 }
    ] }], readBy: {} }))
    const button = registerPlugin().find(c => c.id === 'chat-button')!
    render(<>{button.render!()}</>)

    expect(screen.getByRole('button', { name: 'Forum · 2' })).toBeTruthy()
  })
})
