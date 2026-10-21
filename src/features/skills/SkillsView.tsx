import { useState } from 'react'

import { Loadable, useLoad } from '@/components/useLoad'
import { rpc } from '@/state/client'
import { toast } from '@/state/store'

interface HubHit {
  name: string
  description?: string
  source?: string
  identifier?: string
  [k: string]: unknown
}

/** Installed skills (grouped by category) + Skills Hub search / inspect / install. */
export function SkillsView() {
  const installed = useLoad(() => rpc<{ skills?: Record<string, string[]> }>('skills.manage', { action: 'list' }))
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<HubHit[] | null>(null)
  const [inspect, setInspect] = useState<unknown>(null)

  const search = async () => {
    try {
      const r = await rpc<{ results?: HubHit[] }>('skills.manage', { action: 'search', query }, 60_000)
      setHits(r.results ?? [])
    } catch (e) {
      toast(String(e), 'error')
    }
  }

  const act = async (action: 'inspect' | 'install', name: string) => {
    try {
      const r = await rpc<{ info?: unknown; installed?: boolean }>('skills.manage', { action, query: name }, 300_000)

      if (action === 'inspect') {
        setInspect(r.info ?? r)
      } else {
        toast(r.installed ? `Installed ${name}` : `Install of ${name} did not complete`, r.installed ? 'info' : 'warn')
        void installed.reload()
      }
    } catch (e) {
      toast(String(e), 'error')
    }
  }

  const groups = Object.entries(installed.data?.skills ?? {})

  return (
    <div data-part="page" data-page="skills">
      <header>
        <h1>Skills</h1>
        <button onClick={() => void installed.reload()}>Reload</button>
      </header>

      <section aria-label="Skills Hub">
        <h2>Find skills</h2>
        <form
          onSubmit={e => {
            e.preventDefault()
            void search()
          }}
        >
          <input onChange={e => setQuery(e.target.value)} placeholder="Search the Skills Hub" type="search" value={query} />
          <button type="submit">Search</button>
        </form>
        {hits && (
          <ul data-part="list">
            {hits.length === 0 && <li>No results.</li>}
            {hits.map(h => (
              <li key={h.identifier ?? h.name}>
                <strong>{h.name}</strong> {h.source && <small>{h.source}</small>}
                {h.description && <p>{h.description}</p>}
                <button onClick={() => void act('inspect', h.identifier ?? h.name)}>Inspect</button>
                <button onClick={() => void act('install', h.identifier ?? h.name)}>Install</button>
              </li>
            ))}
          </ul>
        )}
        {inspect != null && (
          <details open>
            <summary>Inspect</summary>
            <pre>{JSON.stringify(inspect, null, 2)}</pre>
          </details>
        )}
      </section>

      <section aria-label="Installed">
        <h2>Installed ({groups.reduce((n, [, v]) => n + v.length, 0)})</h2>
        <Loadable error={installed.error} loading={installed.loading} />
        {groups.map(([cat, names]) => (
          <details key={cat}>
            <summary>
              {cat} ({names.length})
            </summary>
            <ul data-part="list">
              {names.map(n => (
                <li key={n}>
                  {n} <button onClick={() => void act('inspect', n)}>Inspect</button>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </section>
    </div>
  )
}
