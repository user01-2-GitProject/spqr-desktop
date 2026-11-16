import { afterAll, expect, test } from 'vitest'

import { allPaneIds } from '@/components/pane-shell/tree/model'
import { registry } from '@/contrib/registry'

const desktop = window.hermesDesktop
window.hermesDesktop = { ...desktop, deepLinkSchemes: ['spqr'] } as Window['hermesDesktop']

const { DEFAULT_TREE, registerLayoutPresets } = await import('./layout-presets')

afterAll(() => {
  window.hermesDesktop = desktop
})

test('SPQR reserves the right side for Files and plugin columns', () => {
  expect(allPaneIds(DEFAULT_TREE)).toEqual(['sessions', 'workspace', 'files'])
})

test('SPQR does not offer terminal-bearing layout presets', () => {
  const dispose = registerLayoutPresets()

  try {
    expect(registry.getArea('layouts').map(item => item.id)).toEqual(['default'])
  } finally {
    dispose()
  }
})

