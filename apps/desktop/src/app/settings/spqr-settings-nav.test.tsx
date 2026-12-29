import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { stubResizeObserver } from '@/test/jsdom'

stubResizeObserver()

await import('./index')

const desktop = window.hermesDesktop

async function openSettings(scheme: string, tab: string, pinnedView?: 'about') {
  window.hermesDesktop = { ...desktop, api: async () => ({}), deepLinkSchemes: [scheme] } as Window['hermesDesktop']
  vi.resetModules()
  const { SettingsView } = await import('./index')
  const { MemoryRouter } = await import('react-router')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')

  render(
    <MemoryRouter initialEntries={[`/settings?tab=${tab}`]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SettingsView onClose={() => {}} pinnedView={pinnedView} />
      </QueryClientProvider>
    </MemoryRouter>
  )
}

const inNav = (name: string) => screen.queryAllByRole('button', { name }).length > 0

describe('settings pages that need Hermes itself', () => {
  afterEach(() => {
    cleanup()
    window.hermesDesktop = desktop
    vi.resetModules()
  })

  it.each([
    { scheme: 'hermes', listed: true },
    { scheme: 'spqr', listed: false }
  ])('are listed in $scheme: $listed', async ({ scheme, listed }) => {
    await openSettings(scheme, 'notifications')

    expect(['Billing', 'About'].map(inNav)).toEqual([listed, listed])
    expect(['Notifications', 'Plugins', 'Sessions', 'Gateways'].map(inNav)).toEqual([true, true, true, true])
  })

  it.each([
    { scheme: 'hermes', opens: true },
    { scheme: 'spqr', opens: false }
  ])('open from a saved link in $scheme: $opens', async ({ scheme, opens }) => {
    await openSettings(scheme, 'about')

    expect(screen.queryAllByText('Version & updates').length > 0).toBe(opens)
  })

  it.each([
    { scheme: 'hermes', updates: true },
    { scheme: 'spqr', updates: false }
  ])('Gateways opens in $scheme, with remote Hermes updates: $updates', async ({ scheme, updates }) => {
    await openSettings(scheme, 'connections')

    expect(inNav('Saved connections')).toBe(true)
    expect(inNav('Remote updates')).toBe(updates)
  })

  it('keep their entry in a settings window pinned to them', async () => {
    await openSettings('spqr', 'about', 'about')

    expect(inNav('About')).toBe(true)
  })
})
