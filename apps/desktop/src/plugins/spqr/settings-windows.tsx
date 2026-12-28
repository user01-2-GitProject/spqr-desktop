import {
  host,
  raiseSpqrWindow,
  SETTINGS_SECTIONS,
  SettingsView,
  type SettingsViewId,
  setTreePaneHidden
} from '@hermes/plugin-sdk'
import { Suspense, useEffect, useState } from 'react'
import {
  MemoryRouter,
  UNSAFE_LocationContext,
  useLocation,
  useNavigate
} from 'react-router'

export interface SettingsWindowDefinition {
  id: string
  labelKey?: string
  plugin?: string
  title: string
  view: SettingsViewId
}

export const SETTINGS_WINDOWS: readonly SettingsWindowDefinition[] = [
  ...SETTINGS_SECTIONS.map(section => ({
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
  { id: 'settings-plugin-library', plugin: 'spqr:library', title: 'Library of Alexandria', view: 'plugins' }
]

export const settingsWindowPaneId = (window: SettingsWindowDefinition) => `spqr:${window.id}`

export const settingsWindowId = (view: SettingsViewId) => {
  const window = SETTINGS_WINDOWS.find(item => item.view === view && !item.plugin)

  return window ? settingsWindowPaneId(window) : undefined
}

/** Where a window that is not mounted yet was asked to open. */
const requestedQueries = new Map<string, string>()

function takeRequestedPath(id: string): string | undefined {
  const query = requestedQueries.get(id)
  requestedQueries.delete(id)

  return query && `/settings?${query}`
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

      if (detail.id !== id) {return}
      requestedQueries.delete(id)
      navigate(`/settings?${detail.query}`)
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
  const [initial] = useState(() => takeRequestedPath(id) ?? home)

  return (
    <UNSAFE_LocationContext.Provider value={null!}>
      <MemoryRouter initialEntries={[initial]}>
        <SettingsWindowNavigation home={home} id={id} outerNavigate={outerNavigate} />
        <Suspense fallback={null}>
          <SettingsView onClose={() => undefined} pinnedView={view} />
        </Suspense>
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

const isSettingsWindow = (id: string) => SETTINGS_WINDOWS.some(window => settingsWindowPaneId(window) === id)

function showRequestedWindow(event: Event) {
  const id = (event as CustomEvent<string>).detail

  if (isSettingsWindow(id)) {setSettingsWindowVisible(id, true)}
}

function rememberHiddenWindow(event: Event) {
  const id = (event as CustomEvent<string>).detail

  if (isSettingsWindow(id)) {setSettingsWindowVisible(id, false)}
}

function rememberRequestedQuery(event: Event) {
  const { id, query } = (event as CustomEvent<{ id: string; query: string }>).detail
  requestedQueries.set(id, query)
}

export function listenForSettingsWindowRequests() {
  window.addEventListener('spqr:settings-window-show', showRequestedWindow)
  window.addEventListener('spqr:settings-window-hidden', rememberHiddenWindow)
  window.addEventListener('spqr:settings-window-navigate', rememberRequestedQuery)
}
