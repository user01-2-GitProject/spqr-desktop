/** What the open chat has to show, as SPQR's engine reports it (`spqr-engine/shown.mjs`). */

import { host } from '@hermes/plugin-sdk'
import { atom, computed } from 'nanostores'

import type { ShownKind } from './shown-api'

export interface PreviewResult {
  agent: string
  /** Seconds since 1970, when the file was shown or last changed in its turn. */
  at: number
  kind: ShownKind
  needsBuild?: boolean
  path: string
}

export interface PreviewTurn {
  agent: string
  changed: { complete: boolean; files: { change: 'changed' | 'deleted' | 'new'; path: string }[]; total: number }
  ended: number | null
  state: 'failed' | 'finished' | 'stopped' | 'working'
  task: string
}

export interface PreviewState {
  needs_build: boolean
  project: string | null
  results: PreviewResult[]
  session_id: string
  /** Whether SPQR knows how to start this project. */
  starts?: boolean
  turn: PreviewTurn | null
}

/** The one project that SPQR has started for this window (`spqr-engine/running.mjs`). */
export interface RunState {
  id: string
  log: string
  project: string
  status: 'failed' | 'installing' | 'running' | 'starting'
}

const PANE = 'spqr:preview'

/** The open chat's state, or null while there is no chat. */
export const $preview = atom<null | PreviewState>(null)

export const $run = atom<null | RunState>(null)

/** Per chat, the time of the newest result that was on screen. */
const $seen = atom<Record<string, number>>({})

const newest = (state: null | PreviewState) => state?.results[0]?.at ?? 0

/** How many results of the open chat came while the window was hidden. */
export const $unseenResults = computed([$preview, $seen], (state, seen) =>
  state ? state.results.filter(result => result.at > (seen[state.session_id] ?? 0)).length : 0
)

/** Keep `$preview` on the chat that is open. Returns the way to stop. */
export function followOpenChat(): () => void {
  const { focusedSessionId, gateway } = host.state
  const visible = host.paneVisibility(PANE)
  let changes = 0

  const show = (state: PreviewState) => {
    const { session_id: id } = state

    // Results from before this chat was opened are not news.
    if (visible.get() || !(id in $seen.get())) {
      $seen.set({ ...$seen.get(), [id]: newest(state) })
    }

    $preview.set(state)
  }

  const load = async () => {
    const id = focusedSessionId.get()
    const asked = ++changes

    if ($preview.get()?.session_id !== id) {
      $preview.set(null)
    }

    if (id && gateway.get() === 'open') {
      const state = await host.request<PreviewState>('spqr.preview', { session_id: id }).catch(() => null)

      if (state && asked === changes) {
        show(state)
      }
    }
  }

  const loadRun = async () => {
    if (gateway.get() === 'open') {
      $run.set((await host.request<{ run: null | RunState }>('spqr.run', {}).catch(() => null))?.run ?? null)
    }
  }

  const stops = [
    focusedSessionId.listen(() => void load()),
    gateway.listen(() => {
      void load()
      void loadRun()
    }),
    host.onEvent('spqr.run', event => $run.set((event.payload as unknown as { run: null | RunState }).run)),
    visible.listen(shown => {
      const state = $preview.get()

      if (shown && state) {
        show(state)
      }
    }),
    host.onEvent('spqr.preview', event => {
      const state = event.payload as unknown as PreviewState

      if (state.session_id === focusedSessionId.get()) {
        changes += 1
        show(state)
      }
    })
  ]

  void load()
  void loadRun()

  return () => stops.forEach(stop => stop())
}
