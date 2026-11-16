import { useEffect } from 'react'
import {
  MemoryRouter,
  UNSAFE_LocationContext,
  useLocation,
  useNavigate
} from 'react-router'

import { SettingsView } from '@/app/settings'
import { SECTIONS } from '@/app/settings/constants'
import type { SettingsView as SettingsViewId } from '@/app/settings/types'
import { host } from '@hermes/plugin-sdk'

import { raiseSpqrWindow } from '@/components/pane-shell/tree/spqr-floating-state'
import { setTreePaneHidden } from '@/components/pane-shell/tree/store'

export interface SettingsWindowDefinition {
  id: string
  labelKey?: string
  plugin?: string
  title: string
  view: SettingsViewId
}

export const SETTINGS_WINDOWS: readonly SettingsWindowDefinition[] = [
  ...SECTIONS.map(section => ({
    id: `settings-config-${section.id}`,
    title: section.label,
    view: `config:${section.id}` as SettingsViewId
  })),
  { id: 'settings-providers', labelKey: 'providers', title: 'Providers', view: 'providers' },
  { id: 'settings-keybinds', labelKey: 'keybinds', title: 'Keybinds', view: 'keybinds' },
  { id: 'settings-keys', labelKey: 'apiKeys', title: 'API keys', view: 'keys' },
  { id: 'settings-vault', labelKey: 'vault', title: 'Credential vault', view: 'vault' },
  { id: 'settings-notifications', labelKey: 'notifications', title: 'Notifications', view: 'notifications' },
  { id: 'settings-sessions', labelKey: 'sessions', title: 'Sessions', view: 'sessions' },
  { id: 'settings-plugins', labelKey: 'plugins', title: 'Plugins', view: 'plugins' },
  { id: 'settings-about', labelKey: 'about', title: 'About', view: 'about' },
  { id: 'settings-plugin-library', plugin: 'spqr:library', title: 'Library of Alexandria', view: 'plugins' }
]

export const settingsWindowPaneId = (window: SettingsWindowDefinition) => `spqr:${window.id}`
export const settingsWindowId = (view: SettingsViewId) => {
  const window = SETTINGS_WINDOWS.find(item => item.view === view && !item.plugin)
  return window ? settingsWindowPaneId(window) : undefined
}

function SettingsWindowNavigation({ id, outerNavigate, home }: { id: string; outerNavigate: ReturnType<typeof useNavigate>; home: string }) {
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    if (location.pathname.startsWith('/settings')) {return}
    outerNavigate(`${location.pathname}${location.search}${location.hash}`)
    navigate(home, { replace: true })
  }, [home, location, navigate, outerNavigate])

  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; query: string }>).detail
      if (detail.id === id) {navigate(`/settings?${detail.query}`)}
    }
    window.addEventListener('spqr:settings-window-navigate', open)
    return () => window.removeEventListener('spqr:settings-window-navigate', open)
  }, [id, navigate])

  return null
}

export function SettingsWindow({ view, plugin }: { view: SettingsViewId; plugin?: string }) {
  const outerNavigate = useNavigate()
  const params = new URLSearchParams({ tab: view })
  if (plugin) {params.set('plugin', plugin)}
  const home = `/settings?${params}`
  const id = plugin ? 'spqr:settings-plugin-library' : `spqr:settings-${view.replaceAll(':', '-')}`

  return (
    <UNSAFE_LocationContext.Provider value={null!}>
      <MemoryRouter initialEntries={[home]}>
        <SettingsWindowNavigation home={home} id={id} outerNavigate={outerNavigate} />
        <SettingsView onClose={() => undefined} pinnedView={view} />
      </MemoryRouter>
    </UNSAFE_LocationContext.Provider>
  )
}

const VISIBLE_KEY = 'spqr:settings-windows-visible:v1'
const visibleIds = () => {
  try {
    const value = JSON.parse(localStorage.getItem(VISIBLE_KEY) || '[]')
    return new Set<string>(Array.isArray(value) ? value.filter(id => typeof id === 'string') : [])
  } catch {
    return new Set<string>()
  }
}

const saveVisible = (ids: ReadonlySet<string>) => localStorage.setItem(VISIBLE_KEY, JSON.stringify([...ids]))

export function setSettingsWindowVisible(id: string, visible: boolean) {
  const ids = visibleIds()
  if (visible) {ids.add(id)} else {ids.delete(id)}
  saveVisible(ids)
  setTreePaneHidden(id, !visible)
  if (visible) {
    host.revealPane(id)
    raiseSpqrWindow(id)
  }
}

export function restoreSettingsWindowVisibility() {
  const shown = visibleIds()
  SETTINGS_WINDOWS.forEach(window => {
    const id = settingsWindowPaneId(window)
    setTreePaneHidden(id, !shown.has(id))
  })
}

export function rememberHiddenSettingsWindow(id: string) {
  if (id.startsWith('spqr:settings-')) {setSettingsWindowVisible(id, false)}
}
