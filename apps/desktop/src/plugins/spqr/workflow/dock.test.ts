// @vitest-environment jsdom

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The plugin imports the numeral ticker, which starts a timer on import.
vi.mock('../numerals', () => ({ startRomanNumerals: vi.fn() }))

const TREE_KEY = 'hermes.desktop.layoutTree.v2'

// The shape an install persisted while Workflow still split a column off the
// centre: sessions | workspace | workflow | files as four sibling columns.
const centreWorkflowTree = {
  type: 'split',
  id: 'root',
  orientation: 'row',
  weights: [1, 3, 1, 1],
  children: [
    { type: 'group', id: 'g-sessions', panes: ['sessions'], active: 'sessions' },
    { type: 'group', id: 'g-main', panes: ['workspace'], active: 'workspace' },
    { type: 'group', id: 'g-workflow', panes: ['spqr:workflow'], active: 'spqr:workflow' },
    { type: 'group', id: 'g-files', panes: ['files'], active: 'files' }
  ]
}

// The shape the moved pane persists: a tab in the sidebar strip, beside
// SESSIONS (and the SPQR menu pane).
const sidebarWorkflowTree = {
  type: 'split',
  id: 'root',
  orientation: 'row',
  weights: [1, 3, 1],
  children: [
    {
      type: 'group',
      id: 'g-sessions',
      panes: ['sessions', 'spqr:command', 'spqr:workflow'],
      active: 'spqr:workflow'
    },
    { type: 'group', id: 'g-main', panes: ['workspace'], active: 'workspace' },
    { type: 'group', id: 'g-files', panes: ['files'], active: 'files' }
  ]
}

/**
 * Boot the layout store with the plugin's REAL pane data.
 *
 * `contrib/plugin.ts` namespaces every contribution as `<pluginId>:<id>`; the
 * forwarder here mirrors that so the test exercises the shipped dock hints
 * rather than a copy of them.
 */
async function boot(tree: object) {
  window.localStorage.setItem(TREE_KEY, JSON.stringify(tree))

  const { registry } = await import('@/contrib/registry')
  const store = await import('@/components/pane-shell/tree/store')
  const model = await import('@/components/pane-shell/tree/model')
  const { default: plugin } = await import('../plugin')

  registry.register({
    id: 'sessions',
    area: 'panes',
    title: 'sessions',
    data: { placement: 'left' },
    render: () => null
  })
  registry.register({
    id: 'workspace',
    area: 'panes',
    title: 'chat',
    data: { placement: 'main' },
    render: () => null
  })
  registry.register({
    id: 'files',
    area: 'panes',
    title: 'files',
    data: { placement: 'right' },
    render: () => null
  })

  const ctx = {
    i18n: { onLocaleChange: vi.fn(), register: vi.fn(), t: (key: string) => key },
    register: (contribution: { area: string; id: string; render?: () => unknown; title?: string; data?: unknown }) => {
      // Only panes reach the layout registry; nav/titlebar/statusbar slots
      // are irrelevant to placement.
      if (contribution.area === 'panes') {
        registry.register({ ...contribution, id: `spqr:${contribution.id}` } as never)
      }

      return () => undefined
    },
    registerSettingsPage: vi.fn()
  }

  plugin.register(ctx as never)
  store.watchContributedPanes()

  return { model, store }
}

describe('Workflow pane placement (sidebar menu, never the centre)', () => {
  beforeAll(async () => {
    // Transform the plugin's module graph once, outside the first test's
    // deadline; each test still boots a fresh instance after resetModules.
    await import('../plugin')
    vi.resetModules()
  })

  beforeEach(() => {
    window.localStorage.clear()
    vi.resetModules()
  })

  afterEach(() => {
    vi.resetModules()
  })

  it('re-homes a Workflow column parked beside the workspace into the sidebar strip', async () => {
    const { model, store } = await boot(centreWorkflowTree)

    const tree = store.$layoutTree.get()!
    const sessions = model.findGroupOfPane(tree, 'sessions')!
    const workflow = model.findGroupOfPane(tree, 'spqr:workflow')!

    // Same group as SESSIONS: the grapevines are a tab in the menu column.
    expect(workflow.id).toBe(sessions.id)
    expect(workflow.panes).toContain('spqr:workflow')
    expect(workflow.panes).toContain('sessions')
    // The re-home is silent — it must not steal the tab the user was on.
    expect(sessions.active).toBe('sessions')
    // ...and the centre is left with the workspace alone.
    expect(model.findGroupOfPane(tree, 'workspace')!.panes).toEqual(['workspace'])
    // The move is persisted, so the next launch starts from the sidebar shape.
    expect(window.localStorage.getItem(TREE_KEY)).toContain('"spqr:workflow"')
  })

  it('leaves an already-tabbed Workflow where it is and keeps its tab active', async () => {
    const { model, store } = await boot(sidebarWorkflowTree)

    const tree = store.$layoutTree.get()!
    const sessions = model.findGroupOfPane(tree, 'sessions')!
    const workflow = model.findGroupOfPane(tree, 'spqr:workflow')!

    expect(workflow.id).toBe(sessions.id)
    expect(workflow.panes).toEqual(['sessions', 'spqr:command', 'spqr:workflow'])
    // No focus steal: the user's selected tab survives the boot pass.
    expect(workflow.active).toBe('spqr:workflow')
    expect(model.findGroupOfPane(tree, 'workspace')!.panes).toEqual(['workspace'])
  })

  it('re-homes again on the NEXT boot after a drag left Workflow in the centre', async () => {
    const first = await boot(centreWorkflowTree)

    expect(
      first.model.findGroupOfPane(first.store.$layoutTree.get()!, 'spqr:workflow')!.id
    ).toBe(first.model.findGroupOfPane(first.store.$layoutTree.get()!, 'sessions')!.id)

    // The user drags Workflow back out into its own centre column...
    first.store.$layoutTree.set(JSON.parse(JSON.stringify(centreWorkflowTree)))
    first.store.persistTree()
    vi.resetModules()

    // ...the next launch honours the owner's dock hint anyway.
    const second = await boot(centreWorkflowTree)
    const tree = second.store.$layoutTree.get()!

    expect(
      second.model.findGroupOfPane(tree, 'spqr:workflow')!.id
    ).toBe(second.model.findGroupOfPane(tree, 'sessions')!.id)
    expect(second.model.findGroupOfPane(tree, 'workspace')!.panes).toEqual(['workspace'])
  })
})
