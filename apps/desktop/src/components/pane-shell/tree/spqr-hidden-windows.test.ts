import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registry } from '@/contrib/registry'

import { group, split } from './model'
import {
  $hiddenSpqrWindows,
  $hiddenTreePanes,
  $layoutTree,
  markUserActedSinceLaunch,
  resetLayoutTree,
  restoreTreePane,
  revealTreePane,
  setSpqrWindowHidden,
  setTreePaneHidden,
  showAllHiddenSpqrWindows
} from './store'

vi.mock('@/store/notifications', () => ({ notify: vi.fn() }))

const disposers: (() => void)[] = []

function registerPane(id: string, data: Record<string, unknown> = { placement: 'main', hideOnly: true }) {
  disposers.push(registry.register({ area: 'panes', data, id, render: () => null, title: id }))
}

function spqrTree() {
  registerPane('workspace', { placement: 'main', uncloseable: true })
  registerPane('spqr:forum')
  registerPane('spqr:bridge')
  $layoutTree.set(
    split('row', [
      group(['workspace'], { active: 'workspace', id: 'g-main' }),
      group(['spqr:forum', 'spqr:bridge'], { active: 'spqr:forum', id: 'g-right' })
    ])
  )
}

const SAVED_KEY = 'hermes.desktop.hiddenSpqrWindows.v1'
const savedHiddenWindows = () => JSON.parse(window.localStorage.getItem(SAVED_KEY) ?? '[]') as string[]

beforeEach(() => {
  window.localStorage.clear()
  $hiddenSpqrWindows.set(new Set())
  $hiddenTreePanes.set(new Set())
})

afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
})

describe('user-hidden SPQR windows', () => {
  it('saves a user hide so it survives a restart', () => {
    spqrTree()
    setSpqrWindowHidden('spqr:forum', true)

    expect($hiddenTreePanes.get().has('spqr:forum')).toBe(true)
    expect(savedHiddenWindows()).toContain('spqr:forum')
  })

  it('applies saved hides at boot before anything draws', async () => {
    setSpqrWindowHidden('spqr:forum', true)
    setSpqrWindowHidden('spqr:bridge', true)
    const saved = window.localStorage.getItem(SAVED_KEY)

    vi.resetModules()
    window.localStorage.clear()
    window.localStorage.setItem(SAVED_KEY, saved ?? '[]')
    const fresh = await import('./store')

    expect([...fresh.$hiddenTreePanes.get()].sort()).toEqual(['spqr:bridge', 'spqr:forum'])
  })

  it('ignores reactive un-hides (bindings, adoption) at any time', () => {
    spqrTree()
    setSpqrWindowHidden('workspace', true)
    markUserActedSinceLaunch()

    setTreePaneHidden('workspace', false)

    expect($hiddenTreePanes.get().has('workspace')).toBe(true)
    expect(savedHiddenWindows()).toContain('workspace')
  })

  it('a reveal the user asks for (session open, New Chat, ⌘G, presets) brings the window back', () => {
    spqrTree()
    setSpqrWindowHidden('workspace', true)
    setSpqrWindowHidden('spqr:bridge', true)
    markUserActedSinceLaunch()

    revealTreePane('workspace')
    restoreTreePane('spqr:bridge')

    expect($hiddenTreePanes.get().has('workspace')).toBe(false)
    expect($hiddenTreePanes.get().has('spqr:bridge')).toBe(false)
    expect(savedHiddenWindows()).toEqual([])
  })

  it('an explicit show clears the saved hide', () => {
    spqrTree()
    setSpqrWindowHidden('spqr:bridge', true)
    setSpqrWindowHidden('spqr:bridge', false)

    expect($hiddenTreePanes.get().has('spqr:bridge')).toBe(false)
    expect(savedHiddenWindows()).not.toContain('spqr:bridge')
  })

  it('Reset layout brings every hidden window back', () => {
    spqrTree()
    setSpqrWindowHidden('spqr:forum', true)
    setSpqrWindowHidden('spqr:bridge', true)

    resetLayoutTree()

    expect($hiddenSpqrWindows.get().size).toBe(0)
    expect($hiddenTreePanes.get().has('spqr:forum')).toBe(false)
    expect($hiddenTreePanes.get().has('spqr:bridge')).toBe(false)
  })

  it('Windows ▾ Show all / Reset layout bring every hidden window back', () => {
    spqrTree()
    setSpqrWindowHidden('spqr:forum', true)
    setSpqrWindowHidden('workspace', true)

    showAllHiddenSpqrWindows()

    expect($hiddenTreePanes.get().has('spqr:forum')).toBe(false)
    expect($hiddenTreePanes.get().has('workspace')).toBe(false)
    expect(savedHiddenWindows()).toEqual([])
  })

  it.each(['spqr:settings', 'spqr:settings-keybinds', 'spqr:all-settings'])('leaves settings window %s to its own record', id => {
    setSpqrWindowHidden(id, true)

    expect($hiddenSpqrWindows.get().has(id)).toBe(false)
    expect($hiddenTreePanes.get().has(id)).toBe(true)
  })
})
