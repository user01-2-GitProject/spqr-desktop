import { useMemo } from 'react'

import { deleteSession, newSession, openSession, refreshSessions, renameSession } from '@/state/actions'
import { set, useApp } from '@/state/store'

function when(ts?: number) {
  return ts ? new Date(ts * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
}

export function SessionSidebar() {
  const sessions = useApp(s => s.sessions)
  const query = useApp(s => s.sessionQuery)
  const activeStored = useApp(s => (s.activeId ? (s.chats[s.activeId]?.storedId ?? s.activeId) : null))
  // Select a primitive (joined string) so the selector is referentially stable.
  const runningKey = useApp(s => Object.values(s.chats).filter(c => c.running).map(c => c.storedId ?? c.id).join('\n'))
  const runningStored = useMemo(() => new Set(runningKey.split('\n')), [runningKey])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()

    return q ? sessions.filter(r => `${r.title} ${r.preview}`.toLowerCase().includes(q)) : sessions
  }, [sessions, query])

  return (
    <aside aria-label="Sessions" data-part="sessions">
      <div data-part="sessions-toolbar">
        <button onClick={() => void newSession()}>New chat</button>
        <button onClick={() => void refreshSessions()} title="Refresh">
          ↻
        </button>
      </div>
      <input
        aria-label="Search sessions"
        onChange={e => set({ sessionQuery: e.target.value })}
        placeholder="Search sessions"
        type="search"
        value={query}
      />
      <ul data-part="session-list">
        {rows.map(r => (
          <li aria-current={r.id === activeStored ? 'true' : undefined} data-running={runningStored.has(r.id) || undefined} data-source={r.source} key={r.id}>
            <button data-part="session-open" onClick={() => void openSession(r)}>
              <span data-part="session-title">{r.title || r.preview || 'Untitled'}</span>
              <small>
                {when(r.started_at)} · {r.message_count ?? 0} msgs{r.source ? ` · ${r.source}` : ''}
              </small>
            </button>
            <span data-part="session-row-actions">
              <button
                aria-label="Rename"
                onClick={() => {
                  const t = prompt('Rename session', r.title ?? '')

                  if (t != null) {
                    void renameSession(r.id, t)
                  }
                }}
              >
                ✎
              </button>
              <button
                aria-label="Delete"
                onClick={() => {
                  if (confirm(`Delete "${r.title || 'this session'}"?`)) {
                    void deleteSession(r.id)
                  }
                }}
              >
                ✕
              </button>
            </span>
          </li>
        ))}
      </ul>
    </aside>
  )
}
