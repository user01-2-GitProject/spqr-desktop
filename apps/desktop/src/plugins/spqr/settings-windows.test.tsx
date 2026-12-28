// @vitest-environment jsdom

import type * as PluginSdk from '@hermes/plugin-sdk'
import { host } from '@hermes/plugin-sdk'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { listenForSettingsWindowRequests, SettingsWindow } from './settings-windows'

vi.mock('@hermes/plugin-sdk', async importOriginal => ({
  ...(await importOriginal<typeof PluginSdk>()),
  host: { revealPane: vi.fn() },
  SettingsView: ({ pinnedView }: { pinnedView: string }) => {
    const location = useLocation()
    const navigate = useNavigate()
    return <section aria-label={pinnedView}>
      <output>{`${location.pathname}${location.search}`}</output>
      <button onClick={() => navigate(`${location.pathname}${location.search}&page=detail`)}>Subpage</button>
      <button onClick={() => navigate('/chat')}>Chat</button>
    </section>
  }
}))

function OuterLocation() {
  const location = useLocation()
  return <output aria-label="outer-location">{`${location.pathname}${location.search}`}</output>
}

afterEach(cleanup)

describe('SettingsWindow private routers', () => {
  it('isolates two settings locations from each other and the app URL', async () => {
    render(<MemoryRouter initialEntries={['/workspace']}>
      <OuterLocation />
      <SettingsWindow view="config:appearance" />
      <SettingsWindow view="keybinds" />
    </MemoryRouter>)

    expect(screen.getByLabelText('config:appearance').querySelector('output')?.textContent).toBe('/settings?tab=config%3Aappearance')
    expect(screen.getByLabelText('keybinds').querySelector('output')?.textContent).toBe('/settings?tab=keybinds')
    fireEvent.click(screen.getByLabelText('config:appearance').querySelector('button')!)
    expect(screen.getByLabelText('config:appearance').querySelector('output')?.textContent).toContain('page=detail')
    expect(screen.getByLabelText('keybinds').querySelector('output')?.textContent).toBe('/settings?tab=keybinds')
    expect(screen.getByLabelText('outer-location').textContent).toBe('/workspace')

    await act(() => {
      window.dispatchEvent(new CustomEvent('spqr:settings-window-navigate', {
        detail: { id: 'spqr:settings-keybinds', query: 'tab=keybinds&setting=keybinds.test' }
      }))
    })
    expect(screen.getByLabelText('keybinds').querySelector('output')?.textContent).toContain('setting=keybinds.test')
    expect(screen.getByLabelText('config:appearance').querySelector('output')?.textContent).not.toContain('setting=')
  })

  it('forwards navigation outside settings to the app router', () => {
    render(<MemoryRouter initialEntries={['/workspace']}>
      <OuterLocation />
      <SettingsWindow view="keybinds" />
    </MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }))
    expect(screen.getByLabelText('outer-location').textContent).toBe('/chat')
    expect(screen.getByLabelText('keybinds').querySelector('output')?.textContent).toBe('/settings?tab=keybinds')
  })

  it('opens on the page it was asked for before it was mounted, once', () => {
    listenForSettingsWindowRequests()
    window.dispatchEvent(new CustomEvent('spqr:settings-window-navigate', {
      detail: { id: 'spqr:settings-providers', query: 'tab=providers&pview=keys' }
    }))
    const location = () => screen.getByLabelText('providers').querySelector('output')?.textContent

    render(<MemoryRouter><SettingsWindow view="providers" /></MemoryRouter>)
    expect(location()).toBe('/settings?tab=providers&pview=keys')
    cleanup()
    render(<MemoryRouter><SettingsWindow view="providers" /></MemoryRouter>)
    expect(location()).toBe('/settings?tab=providers')
  })

  it('has no About window, which offers to uninstall Hermes', () => {
    listenForSettingsWindowRequests()
    vi.mocked(host.revealPane).mockClear()

    for (const id of ['spqr:settings-about', 'spqr:settings-keybinds']) {
      window.dispatchEvent(new CustomEvent('spqr:settings-window-show', { detail: id }))
    }

    expect(vi.mocked(host.revealPane).mock.calls).toEqual([['spqr:settings-keybinds']])
  })
})
