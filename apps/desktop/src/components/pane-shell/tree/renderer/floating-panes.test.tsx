/**
 * Live-behavior test for FloatingPanes: mounts the REAL component into a real
 * DOM and drives real pointer/resize events. This is the closest thing to
 * "running it" without an Electron main process — it exercises the rendered
 * element's computed geometry, not the pure geometry module (that's
 * floating-rect.test.ts).
 */

import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { registry as contributionRegistry } from '@/contrib/registry'
import { reactRoot } from '@/test/react-root'

import type { FloatingPanes as FloatingPanesComponent } from './floating-panes'
import type { KeepAlivePanes as KeepAlivePanesComponent } from './keep-alive-panes'

let registry: typeof contributionRegistry
let FloatingPanes: typeof FloatingPanesComponent
let KeepAlivePanes: typeof KeepAlivePanesComponent

const mount = reactRoot()
let disposers: (() => void)[] = []

const card = () => document.querySelector<HTMLElement>('[data-floating-pane="hud"]')

const grab = () => card()!.querySelector('header')!

/** jsdom has no real pointer events; PointerEvent falls back to MouseEvent. */
function pointer(target: Element, type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y })

  Object.defineProperty(event, 'pointerId', { value: 1 })

  act(() => {
    target.dispatchEvent(event)
  })
}

function resizeWindow(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width, writable: true })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height, writable: true })

  act(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

function registerHud(data: Record<string, unknown>) {
  disposers.push(
    registry.register({
      area: 'panes',
      data,
      id: 'hud',
      render: () => <p data-testid="hud-body">live</p>,
      title: 'HUD'
    })
  )
}

describe('FloatingPanes (live DOM)', () => {
  beforeEach(async () => {
    vi.resetModules()
    window.localStorage.clear()
    registry = (await import('@/contrib/registry')).registry
    FloatingPanes = (await import('./floating-panes')).FloatingPanes
    KeepAlivePanes = (await import('./keep-alive-panes')).KeepAlivePanes
    resizeWindow(1440, 900)
    // setPointerCapture / releasePointerCapture don't exist in jsdom.
    Element.prototype.setPointerCapture = vi.fn()
    Element.prototype.releasePointerCapture = vi.fn()
  })

  afterEach(() => {
    mount.unmount()
    disposers.forEach(dispose => dispose())
    disposers = []
  })

  it('mounts a fixed card in the anchored corner with the pane body inside', () => {
    registerHud({ anchor: 'top-right', height: '132px', placement: 'floating', width: '224px' })
    mount.render(<FloatingPanes />)

    const el = card()!

    expect(el).toBeTruthy()
    // 1440 - 224 - 12 margin = 1204; titlebar 34 + 12 = 46.
    expect(el.style.left).toBe('1204px')
    expect(el.style.top).toBe('46px')
    expect(el.style.width).toBe('224px')
    expect(document.querySelector('[data-testid="hud-body"]')?.textContent).toBe('live')
  })

  it('renders nothing for a non-floating placement', () => {
    registerHud({ placement: 'right', width: '224px' })
    mount.render(<FloatingPanes />)

    expect(card()).toBeNull()
  })

  it('moves with a real pointer drag on the header', () => {
    registerHud({ anchor: 'top-left', height: '132px', placement: 'floating', width: '224px' })
    mount.render(<FloatingPanes />)

    expect(card()!.style.left).toBe('12px')

    pointer(grab(), 'pointerdown', 100, 100)
    pointer(grab(), 'pointermove', 260, 240)
    pointer(grab(), 'pointerup', 260, 240)

    expect(card()!.style.left).toBe('172px')
    expect(card()!.style.top).toBe('186px')
  })

  it('persists the dragged position across a remount', () => {
    registerHud({ anchor: 'top-left', height: '132px', placement: 'floating', width: '224px' })
    mount.render(<FloatingPanes />)

    pointer(grab(), 'pointerdown', 100, 100)
    pointer(grab(), 'pointermove', 300, 300)
    pointer(grab(), 'pointerup', 300, 300)

    const moved = card()!.style.left

    mount.unmount()
    mount.render(<FloatingPanes />)

    expect(card()!.style.left).toBe(moved)
  })

  it('rides the right edge when the window shrinks', () => {
    registerHud({ anchor: 'top-right', height: '132px', placement: 'floating', width: '224px' })
    mount.render(<FloatingPanes />)

    expect(card()!.style.left).toBe('1204px')

    resizeWindow(1000, 700)

    // Tracks the edge: 1000 - 224 - 12 = 764.
    expect(card()!.style.left).toBe('764px')
  })

  it('never lets a drag push the card under the titlebar', () => {
    registerHud({ anchor: 'top-left', height: '132px', placement: 'floating', width: '224px' })
    mount.render(<FloatingPanes />)

    pointer(grab(), 'pointerdown', 100, 100)
    pointer(grab(), 'pointermove', 100, -900)
    pointer(grab(), 'pointerup', 100, -900)

    expect(Number.parseFloat(card()!.style.top)).toBeGreaterThanOrEqual(34)
  })

  it('collapses to the header and drops the body, and does not drag from the button', () => {
    registerHud({ anchor: 'top-left', height: '132px', placement: 'floating', width: '224px' })
    mount.render(<FloatingPanes />)

    const before = card()!.style.left
    const toggle = card()!.querySelector('button')!

    // The button is inside the drag handle — [data-floating-no-drag] must
    // stop it starting a drag.
    pointer(toggle, 'pointerdown', 100, 100)
    pointer(grab(), 'pointermove', 400, 400)
    pointer(grab(), 'pointerup', 400, 400)

    expect(card()!.style.left).toBe(before)

    act(() => {
      toggle.click()
    })

    expect(document.querySelector('[data-testid="hud-body"]')).toBeNull()
    expect(card()!.style.height).toBe('')
  })

  it('renders one card per floating contribution', () => {
    registerHud({ anchor: 'top-left', placement: 'floating', width: '224px' })
    disposers.push(
      registry.register({
        area: 'panes',
        data: { anchor: 'bottom-right', placement: 'floating', width: '200px' },
        id: 'hud2',
        render: () => null,
        title: 'HUD 2'
      })
    )

    mount.render(<FloatingPanes />)

    expect(document.querySelectorAll('[data-floating-pane]').length).toBe(2)
  })

  it('renders every tree pane as an independently movable, resizable and visible SPQR window', async () => {
    registerHud({ height: 220, placement: 'main', width: 320 })
    mount.render(<FloatingPanes treePaneIds={['hud']} />)

    const before = Number.parseFloat(card()!.style.width)
    const handle = card()!.querySelector<HTMLElement>('[data-resize-handle="e"]')!
    pointer(handle, 'pointerdown', 400, 300)
    pointer(handle, 'pointermove', 472, 300)
    pointer(handle, 'pointerup', 472, 300)
    expect(Number.parseFloat(card()!.style.width)).toBeGreaterThan(before)

    pointer(grab(), 'pointerdown', 200, 100)
    pointer(grab(), 'pointermove', 264, 164)
    pointer(grab(), 'pointerup', 264, 164)
    expect(Number.parseFloat(card()!.style.left) % 8).toBe(0)
    const { $paneVisible } = await import('../store')
    expect($paneVisible('hud').get()).toBe(true)
  })

  it('raises on interaction and keeps a keep-alive body mounted through move and resize', () => {
    const desktop = window.hermesDesktop
    window.hermesDesktop = { ...desktop, deepLinkSchemes: ['spqr'] } as Window['hermesDesktop']
    let mounts = 0
    disposers.push(registry.register({ area: 'panes', data: { lifecycleKeepAlive: true, placement: 'main' }, id: 'hud', title: 'HUD', render: () => {
      mounts += 1

      return <p>kept</p>
    }}))
    mount.render(<KeepAlivePanes><FloatingPanes treePaneIds={['hud']} /></KeepAlivePanes>)
    const initialZ = Number(card()!.style.zIndex)
    pointer(grab(), 'pointerdown', 100, 100)
    pointer(grab(), 'pointermove', 140, 140)
    pointer(grab(), 'pointerup', 140, 140)
    const handle = card()!.querySelector<HTMLElement>('[data-resize-handle="se"]')!
    pointer(handle, 'pointerdown', 300, 300)
    pointer(handle, 'pointermove', 340, 340)
    pointer(handle, 'pointerup', 340, 340)
    expect(Number(card()!.style.zIndex)).toBeGreaterThanOrEqual(initialZ)
    const layer = card()!.closest('[data-spqr-window-layer]')!
    expect(`${layer.className} ${layer.parentElement?.className}`).toContain('z-45')
    const host = document.querySelector<HTMLElement>('[data-pane-host="hud"]')!
    expect(host.classList.contains('fixed')).toBe(true)
    expect(Number(host.style.zIndex)).toBeGreaterThan(Number(card()!.style.zIndex))
    expect(mounts).toBe(1)
    window.hermesDesktop = desktop
  })

  it('snaps against effective default rects and ignores windows that are not rendered', async () => {
    disposers.push(registry.register({ area: 'panes', data: { placement: 'main' }, id: 'spqr:forum', render: () => null, title: 'Colosseum' }))
    disposers.push(registry.register({ area: 'panes', data: { placement: 'right' }, id: 'files', render: () => null, title: 'Files' }))
    mount.render(<FloatingPanes treePaneIds={['spqr:forum', 'files']} />)

    const workflow = document.querySelector<HTMLElement>('[data-floating-pane="spqr:forum"]')!
    const start = workflow.style.left
    const header = workflow.querySelector('header')!
    pointer(header, 'pointerdown', 100, 100)
    pointer(header, 'pointermove', 105, 100)
    pointer(header, 'pointerup', 105, 100)
    expect(workflow.style.left).toBe(start)

    const { setTreePaneHidden } = await import('../store')
    act(() => setTreePaneHidden('files', true))
    expect(document.querySelector('[data-floating-pane="files"]')).toBeNull()
  })

  it('lets untouched defaults follow the viewport without materializing geometry', () => {
    disposers.push(registry.register({ area: 'panes', data: { placement: 'left' }, id: 'sessions', render: () => null, title: 'Forum' }))
    mount.render(<FloatingPanes treePaneIds={['sessions']} />)
    const sessions = document.querySelector<HTMLElement>('[data-floating-pane="sessions"]')!
    const before = sessions.style.width

    resizeWindow(1000, 700)

    expect(sessions.style.width).not.toBe(before)
    // A viewport resize writes nothing in SPQR, so the key may not exist at all.
    expect(window.localStorage.getItem('hermes.desktop.floatingPanes.v1') ?? '').not.toContain('"sessions":{"x"')
  })

  it('never rewrites a user-placed SPQR window when the app window shrinks, and restores it on grow', () => {
    disposers.push(registry.register({ area: 'panes', data: { placement: 'main' }, id: 'spqr:workflow', render: () => null, title: 'Workflow' }))
    resizeWindow(1920, 1080)
    mount.render(<FloatingPanes treePaneIds={['spqr:workflow']} />)
    const workflow = () => document.querySelector<HTMLElement>('[data-floating-pane="spqr:workflow"]')!
    const header = workflow().querySelector('header')!

    // Any drag stores this window's rectangle as user-placed.
    pointer(header, 'pointerdown', 1700, 50)
    pointer(header, 'pointermove', 1500, 50)
    pointer(header, 'pointerup', 1500, 50)
    const placed = { left: workflow().style.left, width: workflow().style.width }
    const saved = window.localStorage.getItem('hermes.desktop.floatingPanes.v1')

    resizeWindow(1100, 716)

    // Drawn inside the smaller app window…
    expect(Number.parseFloat(workflow().style.left) + Number.parseFloat(workflow().style.width)).toBeLessThanOrEqual(1100)
    // …but the saved arrangement is untouched…
    expect(window.localStorage.getItem('hermes.desktop.floatingPanes.v1')).toBe(saved)

    resizeWindow(1920, 1080)

    // …so growing the app window brings the window back exactly where it was.
    expect({ left: workflow().style.left, width: workflow().style.width }).toEqual(placed)
  })

  it('keeps z ranks bounded and visibility stable during pointer moves', async () => {
    registerHud({ placement: 'main' })
    mount.render(<FloatingPanes treePaneIds={['hud']} />)
    const { $spqrFloatingVisible } = await import('../spqr-floating-state')
    const snapshots: string[] = []
    const unlisten = $spqrFloatingVisible.listen(value => snapshots.push([...value].sort().join(',')))

    for (let index = 0; index < 30; index += 1) {
      pointer(grab(), 'pointerdown', 100, 100)
      pointer(grab(), 'pointermove', 101 + index, 101)
      pointer(grab(), 'pointerup', 101 + index, 101)
    }

    unlisten()
    expect(Number(card()!.style.zIndex)).toBeLessThanOrEqual(0)
    expect(snapshots.filter((value, index) => index > 0 && value !== snapshots[index - 1])).toEqual([])
  })

  it('does not write geometry during pointermove and keeps stable hidden windows recoverable', async () => {
    disposers.push(registry.register({ area: 'panes', data: { placement: 'right' }, id: 'files', render: () => null, title: 'Files' }))
    mount.render(<FloatingPanes treePaneIds={['files']} />)
    const files = document.querySelector<HTMLElement>('[data-floating-pane="files"]')!
    const header = files.querySelector('header')!
    const { onPersistenceEvent } = await import('@/lib/storage')
    const writes: string[] = []

    const unlisten = onPersistenceEvent(event => {
      if (event.op === 'write' && event.key.includes('floatingPanes')) {writes.push(event.key)}
    })

    pointer(header, 'pointerdown', 100, 100)
    writes.length = 0
    pointer(header, 'pointermove', 140, 140)
    pointer(header, 'pointermove', 180, 180)
    expect(writes).toEqual([])
    pointer(header, 'pointerup', 180, 180)
    expect(writes.length).toBeGreaterThan(0)

    unlisten()
    act(() => files.querySelector<HTMLButtonElement>('[aria-label="Hide Files"]')!.click())
    const { $dismissedPanes, $hiddenTreePanes } = await import('../store')
    const { $spqrFloatingWindowIds } = await import('../spqr-floating-state')
    expect($dismissedPanes.get().has('files')).toBe(false)
    expect($hiddenTreePanes.get().has('files')).toBe(true)
    expect($spqrFloatingWindowIds.get().has('files')).toBe(true)
  })

  it('renders a classic floating-placement pane as an SPQR window, in front, at its authored corner', () => {
    disposers.push(registry.register({ area: 'panes', data: { placement: 'left' }, id: 'sessions', render: () => null, title: 'Forum' }))
    disposers.push(registry.register({ area: 'panes', data: { anchor: 'top-right', height: 300, placement: 'floating', width: 400 }, id: 'graph', render: () => null, title: 'Graph' }))
    window.localStorage.setItem('hermes.desktop.floatingPanes.v1', JSON.stringify({ version: 2, rects: { sessions: { z: 0 } } }))
    resizeWindow(1920, 1080)
    // `graph` is not a tree pane: only `sessions` is handed over by the tree.
    mount.render(<FloatingPanes treePaneIds={['sessions']} />)

    const graph = document.querySelector<HTMLElement>('[data-floating-pane="graph"]')!
    const sessions = document.querySelector<HTMLElement>('[data-floating-pane="sessions"]')!

    expect(graph).not.toBeNull()
    expect(graph.style.width).toBe('400px')
    expect(Number.parseFloat(graph.style.left) + 400).toBeGreaterThan(1500)
    expect(Number(graph.style.zIndex)).toBeGreaterThan(Number(sessions.style.zIndex))
  })

  it('folds and unfolds every window at once without fixing their size, and opening one unfolds it', async () => {
    const { $spqrFloatingVisible, foldSpqrWindows, openSpqrWindow } = await import('../spqr-floating-state')
    const register = (id: string) => disposers.push(registry.register({ area: 'panes', data: { placement: 'main' }, id, render: () => <p>{id} body</p>, title: id }))
    const { $layoutTree, $paneVisible } = await import('../store')
    const { group } = await import('../model')
    register('workspace')
    register('files')
    act(() => $layoutTree.set(group(['files'])))
    mount.render(<FloatingPanes treePaneIds={['workspace', 'files']} />)
    expect([...$spqrFloatingVisible.get()].sort()).toEqual(['files', 'workspace'])

    act(() => foldSpqrWindows(true))
    expect($spqrFloatingVisible.get().size).toBe(0)
    expect($paneVisible('files').get()).toBe(false)
    expect(document.body.textContent).not.toContain('files body')
    expect(window.localStorage.getItem('hermes.desktop.floatingPanes.v1')).not.toContain('"width"')

    act(() => openSpqrWindow('files'))
    expect([...$spqrFloatingVisible.get()]).toEqual(['files'])

    act(() => foldSpqrWindows(false))
    expect([...$spqrFloatingVisible.get()].sort()).toEqual(['files', 'workspace'])
  })

  it('hides every open window at once, keeps chats open, and Show all brings them back', async () => {
    const { hideSpqrWindows } = await import('../spqr-floating-state')
    const { $hiddenSpqrWindows, showAllHiddenSpqrWindows } = await import('../store')
    const settingsHidden = vi.fn()
    window.addEventListener('spqr:settings-window-hidden', settingsHidden)
    const ids = ['workspace', 'session-tile:a', 'spqr:settings-keybinds']
    ids.forEach(id => disposers.push(registry.register({ area: 'panes', data: { placement: 'main' }, id, render: () => null, title: id })))
    mount.render(<FloatingPanes treePaneIds={ids} />)

    act(() => hideSpqrWindows())
    window.removeEventListener('spqr:settings-window-hidden', settingsHidden)
    expect(document.querySelectorAll('[data-floating-pane]')).toHaveLength(0)
    expect([...$hiddenSpqrWindows.get()].sort()).toEqual(['session-tile:a', 'workspace'])
    expect(settingsHidden).toHaveBeenCalledTimes(1)

    act(() => showAllHiddenSpqrWindows())
    expect(document.querySelector('[data-floating-pane="workspace"]')).not.toBeNull()
    expect(document.querySelector('[data-floating-pane="session-tile:a"]')).not.toBeNull()
  })

  it('brings a reopened window in front of the one that would cover it', async () => {
    const { openSpqrWindow, raiseSpqrWindow } = await import('../spqr-floating-state')
    const { setTreePaneHidden } = await import('../store')

    for (const id of ['spqr:forum', 'spqr:preview']) {
      disposers.push(registry.register({ area: 'panes', data: { placement: 'main' }, id, render: () => null, title: id }))
    }

    mount.render(<FloatingPanes treePaneIds={['spqr:forum', 'spqr:preview']} />)
    const z = (id: string) => Number(document.querySelector<HTMLElement>(`[data-floating-pane="${id}"]`)!.style.zIndex)
    act(() => raiseSpqrWindow('spqr:preview'))
    act(() => raiseSpqrWindow('spqr:forum'))
    act(() => setTreePaneHidden('spqr:preview', true))
    act(() => {
      setTreePaneHidden('spqr:preview', false)
      openSpqrWindow('spqr:preview')
    })
    expect(z('spqr:preview')).toBeGreaterThan(z('spqr:forum'))
  })

  it('folding one window does not fix its size', () => {
    registerHud({ placement: 'main' })
    mount.render(<FloatingPanes treePaneIds={['hud']} />)
    act(() => card()!.querySelector<HTMLElement>('[aria-label="Collapse HUD"]')!.click())
    act(() => card()!.querySelector<HTMLElement>('[aria-label="Collapse HUD"]')!.click())
    const width = card()!.style.width
    resizeWindow(700, 500)
    expect(card()!.style.width).not.toBe(width)
  })

  it('unfolds a classic floating card when its door opens it', async () => {
    const { openSpqrWindow } = await import('../spqr-floating-state')
    registerHud({ placement: 'floating' })
    mount.render(<FloatingPanes />)
    act(() => card()!.querySelector<HTMLElement>('[aria-label="Collapse HUD"]')!.click())
    expect(document.querySelector('[data-testid="hud-body"]')).toBeNull()
    act(() => openSpqrWindow('hud'))
    expect(document.querySelector('[data-testid="hud-body"]')).not.toBeNull()
  })

  it('uses the live tab title for window chrome', () => {
    disposers.push(registry.register({
      area: 'panes',
      data: { placement: 'main', tabTitle: () => <strong>Live session</strong>, tabTitleText: () => 'Live session' },
      id: 'session-tile:test',
      render: () => null,
      title: 'Stale title'
    }))
    mount.render(<FloatingPanes treePaneIds={['session-tile:test']} />)
    expect(document.querySelector('[data-floating-pane] header')?.textContent).toContain('Live session')
  })
})

describe('SPQR raise ordering', () => {
  it('preserves every other window order and no-ops at the top', async () => {
    const { raisedRanks } = await import('./floating-panes')
    const rects = { workspace: { z: 2 }, workflow: { z: 5 }, party: { z: 1 } }

    expect(raisedRanks(['workspace', 'workflow', 'party'], rects, 'party')).toEqual({
      workspace: { z: 0 },
      workflow: { z: 1 },
      party: { z: 2 }
    })
    expect(raisedRanks(['workspace', 'workflow', 'party'], { workspace: { z: 0 }, workflow: { z: 1 }, party: { z: 2 } }, 'party')).toBeNull()
  })

  it('raises a reopened window even when its old rank looks like the top one', async () => {
    const { raisedRanks } = await import('./floating-panes')
    const rects = { 'spqr:preview': { z: 1 }, 'spqr:forum': { z: 2 }, sessions: { z: 0 } }
    const next = raisedRanks(['spqr:forum'], rects, 'spqr:preview')

    expect(next!['spqr:preview']!.z).toBeGreaterThan(next!['spqr:forum']!.z!)
  })

  it('opens a window with no saved rank in front of every ranked window', async () => {
    const { raisedRanks, stackingOrder } = await import('./floating-panes')
    // `bridge` did not exist when this arrangement was saved.
    const rects = { workspace: { z: 2 }, workflow: { z: 0 }, party: { z: 1 } }

    expect(stackingOrder(['bridge', 'workspace', 'workflow', 'party'], rects)).toEqual(['workflow', 'party', 'workspace', 'bridge'])
    // Raising an old window puts it above the new one and keeps everyone else in place.
    expect(raisedRanks(['bridge', 'workspace', 'workflow', 'party'], rects, 'party')).toEqual({
      workflow: { z: 0 },
      workspace: { z: 1 },
      bridge: { z: 2 },
      party: { z: 3 }
    })
  })

  it('a soft raise (tree activation at startup) never buries an overlay the user has not touched', async () => {
    const { raisedRanks, stackingOrder } = await import('./floating-panes')
    const ids = ['sessions', 'bridge', 'workspace']
    const overlays = new Set(['bridge'])

    // Startup activates the workspace pane: it comes forward among the tile
    // windows, and `bridge` keeps no rank — so it still sorts in front.
    const soft = raisedRanks(ids, {}, 'workspace', overlays, true)!
    expect(soft).toEqual({ sessions: { z: 0 }, workspace: { z: 1 } })
    expect(stackingOrder(ids, soft, overlays).at(-1)).toBe('bridge')

    // A pointer or a titlebar door is a full raise and does go over it.
    const full = raisedRanks(ids, {}, 'workspace', overlays)!
    expect(stackingOrder(ids, full, overlays).at(-1)).toBe('workspace')

    // Once the user has ordered the overlay, a soft raise treats it like any window.
    const touched = { sessions: { z: 0 }, workspace: { z: 1 }, bridge: { z: 2 } }
    expect(stackingOrder(ids, raisedRanks(ids, touched, 'workspace', overlays, true)!, overlays).at(-1)).toBe('workspace')
  })

  it('puts overlay windows in front on a first launch, when nothing has a saved rank', async () => {
    const { stackingOrder } = await import('./floating-panes')

    // Registration order alone would leave `bridge` behind `workspace`.
    expect(stackingOrder(['sessions', 'bridge', 'workspace'], {}, new Set(['bridge']))).toEqual(['sessions', 'workspace', 'bridge'])
    // A saved rank always wins over the overlay default.
    expect(stackingOrder(['sessions', 'bridge', 'workspace'], { bridge: { z: 0 }, sessions: { z: 1 } }, new Set(['bridge']))).toEqual(['bridge', 'sessions', 'workspace'])
  })

  describe('Library/Feynman split migration', () => {
    const rect = (id: string) => {
      const element = mount.container!.querySelector<HTMLElement>(`[data-floating-pane="${id}"]`)!

      return {
        left: Number.parseFloat(element.style.left),
        top: Number.parseFloat(element.style.top),
        width: Number.parseFloat(element.style.width),
        height: Number.parseFloat(element.style.height)
      }
    }

    async function mountSaved(rects: Record<string, Record<string, number>>, version: number) {
      vi.resetModules()
      window.localStorage.setItem('hermes.desktop.floatingPanes.v1', JSON.stringify({ version, rects }))
      const { registry: freshRegistry } = await import('@/contrib/registry')
      const { FloatingPanes: Fresh } = await import('./floating-panes')

      const ids = ['sessions', 'spqr:rooms', 'spqr:command', 'files', 'spqr:chats', 'spqr:feynman']

      for (const id of ids) {
        disposers.push(freshRegistry.register({ area: 'panes', data: { placement: 'main' }, id, render: () => null, title: id }))
      }

      mount.render(<Fresh treePaneIds={ids} />)
    }

    it('re-tiles the left column once, so the new Rooms window does not lie over a saved one', async () => {
      const saved = {
        files: { x: 1100, y: 34, width: 300, height: 400 },
        sessions: { x: 0, y: 34, width: 240, height: 504 },
        'spqr:command': { x: 0, y: 538, width: 240, height: 414 }
      }

      await mountSaved(saved, 3)

      const [projects, rooms, party] = ['sessions', 'spqr:rooms', 'spqr:command'].map(rect)
      expect(rooms!.top).toBe(projects!.top + projects!.height)
      expect(party!.top).toBe(rooms!.top + rooms!.height)
      expect(rect('files')).toEqual({ left: 1100, top: 34, width: 300, height: 400 })
    })

    it('honors a saved place in the left column once the state is v4', async () => {
      await mountSaved({ sessions: { x: 400, y: 200, width: 280, height: 260 } }, 4)

      expect(rect('sessions')).toEqual({ left: 400, top: 200, width: 280, height: 260 })
    })

    it('re-tiles the two split windows instead of drawing the old stacked column over them', async () => {
      // A pre-split arrangement: `spqr:chats` was ONE tall window filling the
      // lower right column — exactly where the Feynman window now opens.
      await mountSaved({
        files: { x: 1100, y: 34, width: 300, height: 400 },
        'spqr:chats': { x: 1100, y: 434, width: 300, height: 420 },
        'spqr:workflow': { x: 40, y: 40, width: 240, height: 200 }
      }, 2)

      const files = rect('files')
      const library = rect('spqr:chats')
      const feynman = rect('spqr:feynman')

      // Windows elsewhere in the user's arrangement keep their exact place.
      expect(files).toEqual({ left: 1100, top: 34, width: 300, height: 400 })

      // The two re-tiled windows never draw over each other…
      const overlaps = library.left < feynman.left + feynman.width &&
        feynman.left < library.left + library.width &&
        library.top < feynman.top + feynman.height &&
        feynman.top < library.top + library.height

      expect(overlaps).toBe(false)
      // …and both sit in the column BELOW the saved Files window.
      expect(library.top).toBeGreaterThanOrEqual(files.top + files.height)
      expect(feynman.top).toBeGreaterThanOrEqual(files.top + files.height)
    })

    it('honors a saved rect for the split windows once the state is v3', async () => {
      await mountSaved({ 'spqr:chats': { x: 900, y: 200, width: 280, height: 260 } }, 3)

      expect(rect('spqr:chats')).toEqual({ left: 900, top: 200, width: 280, height: 260 })
    })
  })
})
