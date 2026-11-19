import { Button } from '@hermes/plugin-sdk'
import { useCallback, useEffect, useRef, useState } from 'react'

import { FeynmanTerminal } from './FeynmanTerminal'
import { DEFAULT_MEMORY_GRAPH_COPY, MemoryGraph } from './memory/MemoryGraph'
import type { MemoryNote } from './memory/types'
import type { LibraryApi, SetupApi } from './setup-api'
import { LIBRARY_CHANGED_EVENT, vaultName } from './library-vault'

/** A reserved region of the SPQR layout whose design is still to come. */
export function Reserved({ label, slot }: { label: string; slot: string }) {
  return (
    <div className="spqr-reserved" data-slot={slot}>
      <span>{label}</span>
    </div>
  )
}

/** The memory map: the shared-memory notes as a linked graph (Obsidian's graph view). */
export function MemoryMap({
  api = window.spqrDesktop?.library,
  setup = window.spqrDesktop?.setup
}: {
  api?: LibraryApi
  setup?: SetupApi
} = {}) {
  const [notes, setNotes] = useState<MemoryNote[]>([])
  const [directory, setDirectory] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [truncated, setTruncated] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)

  const load = useCallback(async () => {
    const current = ++request.current
    setLoading(true)
    try {
      const result = await api?.list()
      if (!result || current !== request.current) {return}
      setDirectory(result.directory)
      setNotes(result.notes)
      setTruncated(result.truncated)
      setSelectedId(selected => result.notes.some(note => note.id === selected) ? selected : null)
      setError('')
    } catch (reason) {
      if (current === request.current) {
        setError(reason instanceof Error ? reason.message : String(reason))
      }
    } finally {
      if (current === request.current) {setLoading(false)}
    }
  }, [api])

  useEffect(() => {
    void load()
    // The Graph window can change the vault too; both windows stay mounted.
    const reload = () => void load()
    window.addEventListener(LIBRARY_CHANGED_EVENT, reload)
    return () => {
      request.current++
      window.removeEventListener(LIBRARY_CHANGED_EVENT, reload)
    }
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
  const copy = {
    ...DEFAULT_MEMORY_GRAPH_COPY,
    empty: directory
      ? 'No Markdown notes found in this Library folder.'
      : 'Choose your Library of Alexandria folder to map its Markdown notes.'
  }

  return (
    <div className="spqr-map">
      <div className="spqr-vault">
        {directory && <span className="spqr-vault-name" title={directory}>{vaultName(directory)}</span>}
        {(directory || !loading) && (
          <Button disabled={!setup || loading} onClick={() => void chooseLibrary()} size="sm" type="button" variant="outline">
            {directory ? 'Change vault…' : 'Choose Library folder'}
          </Button>
        )}
      </div>
      <MemoryGraph copy={copy} notes={notes} onSelect={setSelectedId} selectedId={selectedId} />
      {loading && <p role="status">Reading the Library…</p>}
      {truncated && <p className="text-sm text-(--ui-text-tertiary)">Showing the first notes returned by the Library.</p>}
      {error && <p className="bridge-error" role="alert">{error}</p>}
      {selected && (
        <article aria-label={`Read ${selected.title}`} className="mt-3 max-h-48 overflow-auto rounded border border-(--ui-stroke-secondary) p-3">
          <h5 className="font-medium">{selected.title}</h5>
          <small className="text-(--ui-text-tertiary)">{selected.id}</small>
          <pre className="mt-2 whitespace-pre-wrap font-sans text-sm">{selected.content}</pre>
        </article>
      )}
    </div>
  )
}

/** The Library of Alexandria window: the shared-memory map on its own. */
export function LibraryColumn() {
  return (
    <div className="spqr-library" data-slot="spqr_library">
      <section className="spqr-library-map">
        <h4>Library of Alexandria</h4>
        <MemoryMap />
      </section>
    </div>
  )
}

/**
 * The Feynman window: the terminal tile on its own, separate from the Library
 * it used to share a column with. The terminal starts only when the user
 * presses its launch button.
 */
export function FeynmanColumn() {
  return (
    <div className="spqr-feynman" data-slot="spqr_feynman">
      <section className="spqr-feynman-section">
        <h4>Varro</h4>
        <FeynmanTerminal />
      </section>
    </div>
  )
}
