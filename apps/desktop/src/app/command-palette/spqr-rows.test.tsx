import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { stubResizeObserver } from '@/test/jsdom'

stubResizeObserver()

await import('./index')

const desktop = window.hermesDesktop

async function openPalette(scheme: string, search?: string) {
  window.hermesDesktop = { ...desktop, deepLinkSchemes: [scheme] } as Window['hermesDesktop']
  vi.resetModules()
  const { CommandPalette } = await import('./index')
  const { openCommandPalette } = await import('@/store/command-palette')
  const { registry } = await import('@/contrib/registry')
  const { MemoryRouter } = await import('react-router')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')

  registry.registerMany(
    [
      { id: 'keybinds.panel', label: 'Keyboard shortcuts' },
      { id: 'profile.export', label: 'Export profile…' },
      { id: 'profile.import', label: 'Import profile…' }
    ].map(row => ({ id: row.id, area: 'palette', data: { ...row, run: () => {} } }))
  )
  openCommandPalette()
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CommandPalette />
      </QueryClientProvider>
    </MemoryRouter>
  )
  await screen.findAllByRole('option')

  if (search) {
    fireEvent.change(screen.getByRole('combobox'), { target: { value: search } })
  }

  return screen.queryAllByRole('option').map(row => row.textContent ?? '')
}

const matching = (rows: string[], names: string[]) => names.filter(name => rows.some(row => row.startsWith(name)))

describe('palette rows that need Hermes itself', () => {
  const hermesOnly = [
    'Cron',
    'Restart gateway',
    'Update Hermes',
    'Export profile…',
    'Import profile…',
    'Pets',
    'Generate a pet',
    'About'
  ]

  const kept = [
    'Capabilities',
    'Messaging',
    'Artifacts',
    'Profiles',
    'Memory Graph',
    'Import session',
    'Usage',
    'Keyboard shortcuts',
    'Gateways'
  ]

  afterEach(() => {
    cleanup()
    window.hermesDesktop = desktop
    vi.resetModules()
  })

  it('are all offered in Hermes', async () => {
    const rows = await openPalette('hermes')

    expect(matching(rows, [...hermesOnly, ...kept])).toEqual([...hermesOnly, ...kept])
  })

  it('are left out in SPQR, which keeps the rest', async () => {
    const rows = await openPalette('spqr')

    expect(matching(rows, hermesOnly)).toEqual([])
    expect(matching(rows, kept)).toEqual(kept)
  })

  it.each([
    { scheme: 'hermes', found: true },
    { scheme: 'spqr', found: false }
  ])('are found by searching settings in $scheme: $found', async ({ scheme, found }) => {
    for (const search of ['petdex', 'uninstall', 'remote updates']) {
      const rows = await openPalette(scheme, search)

      expect({ search, found: rows.length > 0 }).toEqual({ search, found })
      cleanup()
    }
  })
})
