import { Button } from '@hermes/plugin-sdk'
import { useCallback, useEffect, useRef, useState } from 'react'

import { DEFAULT_MEMORY_GRAPH_COPY, MemoryGraph } from '@/plugins/spqr/memory/MemoryGraph'
import type { MemoryNote } from '@/plugins/spqr/memory/types'
import { LIBRARY_CHANGED_EVENT, vaultName } from '@/plugins/spqr/library-vault'
import type { LibraryApi, SetupApi } from '@/plugins/spqr/setup-api'

interface Props {
  api?: LibraryApi
  setup?: SetupApi
}

/** Read-only graph of the Library folder chosen during SPQR setup. */
export function ObsidianGraph({
  api = window.spqrDesktop?.library,
  setup = window.spqrDesktop?.setup
}: Props = {}) {
  const [directory, setDirectory] = useState<string | null>(null)
  const [notes, setNotes] = useState<MemoryNote[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Only the newest read may land: a vault change can start a read while an
  // older, slower one (a big vault) is still in flight.
  const request = useRef(0)

  const load = useCallback(async () => {
    const current = ++request.current

    if (!api) {
      setLoading(false)
      setError('The Library reader is unavailable in this build.')
      return
    }

    setLoading(true)
    setError('')
    try {
      const result = await api.list()

      if (current !== request.current) {return}
      setDirectory(result.directory)
      setNotes(result.notes)
      setTruncated(result.truncated)
      setSelectedId(selected => result.notes.some(note => note.id === selected) ? selected : null)
    } catch (reason) {
      if (current === request.current) {setError(reason instanceof Error ? reason.message : String(reason))}
    } finally {
      if (current === request.current) {setLoading(false)}
    }
  }, [api])

  useEffect(() => {
    void load()
    // The Library window can change the vault too; both windows stay mounted.
    const reload = () => void load()
    window.addEventListener(LIBRARY_CHANGED_EVENT, reload)
    return () => window.removeEventListener(LIBRARY_CHANGED_EVENT, reload)
  }, [load])

  const chooseLibrary = async () => {
    if (!setup) {return}
    try {
      const path = await setup.chooseFolder('library')

      if (!path) {return}
      const result = await setup.setLibraryPath(path)

      if (!result.ok) {
        setError(result.error)
        return
      }
      window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  const selected = notes.find(note => note.id === selectedId)

  if (loading) {
    return <p className="p-4 text-sm text-(--ui-text-tertiary)" role="status">Reading the Library…</p>
  }

  if (!directory) {
    return (
      <div className="grid place-items-center gap-3 p-6 text-center text-sm text-(--ui-text-tertiary)">
        <p>Choose your Library of Alexandria folder to map its Markdown notes.</p>
        <Button disabled={!setup} onClick={() => void chooseLibrary()} type="button" variant="outline">
          Choose Library folder
        </Button>
        {error && <p className="text-destructive" role="alert">{error}</p>}
      </div>
    )
  }

  return (
    <div className="grid h-full min-h-[25rem] grid-rows-[minmax(0,1fr)_auto] gap-3 overflow-auto p-3">
      <div>
        <div className="mb-2 flex items-center justify-between gap-2 text-sm text-(--ui-text-tertiary)">
          <span className="min-w-0 truncate" title={directory}>{vaultName(directory)}</span>
          <Button className="shrink-0" disabled={!setup} onClick={() => void chooseLibrary()} size="sm" type="button" variant="outline">
            Change vault…
          </Button>
        </div>
        <MemoryGraph
          copy={{ ...DEFAULT_MEMORY_GRAPH_COPY, empty: 'No Markdown notes found in this Library folder.' }}
          notes={notes}
          onSelect={setSelectedId}
          selectedId={selectedId}
        />
        {truncated && <p className="text-sm text-(--ui-text-tertiary)" role="status">Showing the first 5,000 notes.</p>}
        {error && <p className="text-destructive" role="alert">{error}</p>}
      </div>
      {selected && (
        <article
          aria-label={`Read ${selected.title}`}
          className="max-h-56 overflow-auto rounded-lg border border-(--ui-stroke-secondary) bg-(--ui-bg-secondary) p-3"
        >
          <h3 className="font-medium">{selected.title}</h3>
          <p className="text-xs text-(--ui-text-tertiary)">{selected.id}</p>
          <pre className="mt-2 whitespace-pre-wrap font-sans text-sm">{selected.content}</pre>
        </article>
      )}
    </div>
  )
}

export default ObsidianGraph
