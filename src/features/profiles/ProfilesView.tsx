import { Loadable, useLoad } from '@/components/useLoad'
import type { ProfileRow } from '@/lib/types'
import { selectProfile } from '@/state/actions'
import { gateway } from '@/state/client'
import { useApp } from '@/state/store'

/** Hermes profiles = isolated homes (config, memory, skills, sessions). */
export function ProfilesView() {
  // Always list from the launch profile so every profile is visible.
  const list = useLoad(() => gateway().request<{ profiles?: ProfileRow[] }>('profiles.list', {}))
  const current = useApp(s => s.profile)

  return (
    <div data-part="page" data-page="profiles">
      <header>
        <h1>Profiles</h1>
      </header>
      <Loadable error={list.error} loading={list.loading} />
      <ul data-part="list">
        {list.data?.profiles?.map(p => {
          const active = (current ?? 'default') === p.name || (!current && p.is_default)

          return (
            <li aria-current={active ? 'true' : undefined} key={p.name}>
              <strong>{p.display_name || p.name}</strong>
              <small>
                {p.provider}/{p.model} · {p.skill_count ?? 0} skills
              </small>
              {p.description && <p>{p.description}</p>}
              <button disabled={active} onClick={() => selectProfile(p.is_default ? null : p.name)}>
                {active ? 'Active' : 'Switch'}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
