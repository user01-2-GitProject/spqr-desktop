import { useEffect } from 'react'

import { ErrorBoundary } from './components/ErrorBoundary'
import { Toasts } from './components/Toasts'
import { ChatView } from './features/chat/ChatView'
import { CronView } from './features/cron/CronView'
import { CommandPalette } from './features/palette/CommandPalette'
import { PreviewPane } from './features/preview/PreviewPane'
import { ProfilesView } from './features/profiles/ProfilesView'
import { SettingsView } from './features/settings/SettingsView'
import { SkillsView } from './features/skills/SkillsView'
import { ToolsView } from './features/tools/ToolsView'
import { go, newSession, togglePalette } from './state/actions'
import { boot } from './state/client'
import { NAV } from './state/nav'
import { useApp } from './state/store'


function useHotkeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey

      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        togglePalette()
      } else if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        void newSession()
      } else if (mod && /^[1-6]$/.test(e.key)) {
        e.preventDefault()
        go(NAV[Number(e.key) - 1].view)
      } else if (e.key === 'Escape') {
        togglePalette(false)
      }
    }

    window.addEventListener('keydown', onKey)

    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export function App() {
  const bootState = useApp(s => s.boot)
  const socket = useApp(s => s.socket)
  const view = useApp(s => s.view)
  const hasPreview = useApp(s => s.previews.length > 0)
  const profile = useApp(s => s.profile)

  useHotkeys()

  if (bootState.status !== 'ready') {
    return (
      <main data-part="boot" data-status={bootState.status}>
        {bootState.status === 'booting' ? (
          <p>Starting SPQR…</p>
        ) : (
          <>
            <h1>Couldn't reach Hermes</h1>
            <pre>{bootState.error}</pre>
            <button onClick={() => void boot(true)}>Retry</button>
          </>
        )}
      </main>
    )
  }

  return (
    <div data-part="app" data-preview={hasPreview || undefined}>
      <nav aria-label="Main" data-part="rail">
        {NAV.map(n => (
          <button aria-current={view === n.view ? 'page' : undefined} key={n.view} onClick={() => go(n.view)} title={`Ctrl+${n.key}`}>
            {n.label}
          </button>
        ))}
        <span data-part="spacer" />
        <button onClick={() => togglePalette(true)} title="Ctrl+K">
          Commands
        </button>
        <span data-part="socket" data-state={socket} title={`Gateway: ${socket}`}>
          {profile ?? 'default'} · {socket}
        </span>
      </nav>

      <main data-part="view" data-view={view}>
        <ErrorBoundary resetKey={view}>
        {view === 'chat' && <ChatView />}
        {view === 'skills' && <SkillsView />}
        {view === 'tools' && <ToolsView />}
        {view === 'cron' && <CronView />}
        {view === 'profiles' && <ProfilesView />}
        {view === 'settings' && <SettingsView />}
        </ErrorBoundary>
      </main>

      {hasPreview && <PreviewPane />}
      <CommandPalette />
      <Toasts />
    </div>
  )
}
