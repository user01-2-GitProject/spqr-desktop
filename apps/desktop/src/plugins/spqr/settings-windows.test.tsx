// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'

import { SettingsWindow } from './settings-windows'

vi.mock('@hermes/plugin-sdk', () => ({ host: { revealPane: vi.fn() } }))
vi.mock('@/app/settings', () => ({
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
})
