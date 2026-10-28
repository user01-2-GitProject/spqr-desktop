import './memory.css'

import { Button, CompactMarkdown, ConfirmDialog, Input, Textarea } from '@hermes/plugin-sdk'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { backupBeforeBurn, burnLibrary } from './burn'
import { useMemoryText } from './i18n'
import { parseLinks, resolveLinks } from './links'
import { MemoryGraph } from './MemoryGraph'
import { roman } from './roman'
import type { MemoryApi, MemoryLibrary, MemoryNote } from './types'

const DRAFT_KEY = 'spqr-shared-memory:draft'
type Draft = { id?: string; title: string; content: string; expectedRevision?: string }
const blank = (): Draft => ({ title: '', content: '' })

function restoredDraft(): Draft {
  try {
    const value = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null')

    if (value && typeof value.title === 'string' && typeof value.content === 'string') {return value}
  } catch {
    /* A corrupt presentation draft cannot prevent opening the library. */
  }

  return blank()
}

/** Standalone page: the authority is the shared store, never a selected profile. */
export function MemoryView({ api = window.hermesDesktop?.sharedMemory }: { api?: MemoryApi } = {}) {
  const t = useMemoryText()
  const [library, setLibrary] = useState<MemoryLibrary | null>(null)
  const [draft, setDraft] = useState<Draft>(restoredDraft)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [preview, setPreview] = useState(false)
  const [mode, setMode] = useState<'split' | 'notes' | 'graph'>('split')
  const [deleting, setDeleting] = useState(false)
  const [pendingSelection, setPendingSelection] = useState<Draft | null>(null)
  const [lastSaved, setLastSaved] = useState(false)
  const generation = useRef(0)
  const busy = useRef(false)
  const [burning, setBurning] = useState(false)
  const [burnNote, setBurnNote] = useState('')
  const notes = useMemo(() => library?.notes ?? [], [library])
  const selected = notes.find(note => note.id === draft.id)
  const dirty = draft.title !== (selected?.title ?? '') || draft.content !== (selected?.content ?? '')
  const hasDraft = Boolean(draft.id || draft.title || draft.content)

  const refresh = useCallback(async () => {
    if (!api) {return}
    const ticket = ++generation.current
    setLoading(true)

    try {
      const result = await api.list()

      if (ticket === generation.current) {
        setLibrary(result)
        setError('')
      }
    } catch (e) {
      if (ticket === generation.current) {setError(e instanceof Error ? e.message : 'load_failed')}
    } finally {
      if (ticket === generation.current) {setLoading(false)}
    }
  }, [api])

  useEffect(() => {
    const refreshGeneration = generation
    void refresh()

    const focus = () => {
      if (!busy.current) {void refresh()}
    }

    window.addEventListener('focus', focus)

    const timer = window.setInterval(() => {
      if (!document.hidden && !busy.current) {void refresh()}
    }, 10_000)

    return () => {
      refreshGeneration.current++
      window.removeEventListener('focus', focus)
      window.clearInterval(timer)
    }
  }, [refresh])
  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
    } catch {
      /* Draft remains in memory. */
    }
  }, [draft])
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault()
        event.returnValue = ''
      }
    }

    window.addEventListener('beforeunload', warn)

    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const graph = useMemo(() => resolveLinks(notes), [notes])

  const shown = notes.filter(note =>
    `${note.title}\n${note.content}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())
  )

  const backlinks = notes.filter(note => graph.edges.some(edge => edge.source === note.id && edge.target === draft.id))
  const outgoing = parseLinks(draft.content)

  const applySelection = (next: Draft) => {
    setDraft(next)
    setError('')
    setDeleting(false)
    setLastSaved(false)
  }

  const choose = (note?: MemoryNote, title = '') => {
    if (busy.current) {return}

    const next = note
      ? { id: note.id, title: note.title, content: note.content, expectedRevision: note.revision }
      : { title: title || t('newNote'), content: '' }

    if (dirty) {setPendingSelection(next)}
    else {applySelection(next)}
  }

  const navigateLink = (title: string) => {
    const matches = notes.filter(note => note.title.trim().toLocaleLowerCase() === title.toLocaleLowerCase())

    if (matches.length === 1) {choose(matches[0])}
    else if (!matches.length) {choose(undefined, title)}
    else {
      setQuery(title)
      setError('ambiguous_title')
    }
  }

  const selectGraph = (id: string) => {
    const note = notes.find(item => item.id === id)

    if (note) {choose(note)}
    else {
      const missing = graph.nodes.find(item => item.id === id)

      if (missing) {navigateLink(missing.title)}
    }
  }

  const save = async () => {
    if (!api || busy.current || !draft.title.trim()) {return}
    busy.current = true
    setSaving(true)
    setError('')
    ++generation.current

    try {
      const note = await api.save({ ...draft })
      setLibrary(previous => ({
        directory: previous?.directory ?? '',
        notes: [note, ...(previous?.notes ?? []).filter(item => item.id !== note.id)]
      }))
      setDraft({ id: note.id, title: note.title, content: note.content, expectedRevision: note.revision })
      setLastSaved(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'save_failed')
    } finally {
      busy.current = false
      setSaving(false)
      setLoading(false)
    }
  }

  const remove = async () => {
    if (!api || !draft.id || !draft.expectedRevision || busy.current) {return}
    busy.current = true
    setSaving(true)
    ++generation.current

    try {
      await api.delete({ id: draft.id, expectedRevision: draft.expectedRevision })
      setLibrary(previous => previous && { ...previous, notes: previous.notes.filter(note => note.id !== draft.id) })
      setDraft(blank())
      setDeleting(false)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'delete_failed')
      throw e
    } finally {
      busy.current = false
      setSaving(false)
      setLoading(false)
    }
  }

  const conflict =
    error.includes('conflict') ||
    Boolean(selected && draft.expectedRevision && selected.revision !== draft.expectedRevision)

  if (!api)
    {return (
      <section className="spqr-memory">
        <h1>{t('title')}</h1>
        <p role="status">{t('unavailable')}</p>
      </section>
    )}

  return (
    <section aria-label={t('title')} className="spqr-memory">
      <header className="memory-header">
        <div>
          <h1>{t('title')}</h1>
          <p>{t('subtitle')}</p>
        </div>
        <Button disabled={loading || saving} onClick={() => void refresh()} variant="ghost">
          {t('refresh')}
        </Button>
        <Button disabled={saving} onClick={() => choose()}>
          {t('newNote')}
        </Button>
        <Button
          disabled={saving || !library?.notes.length}
          onClick={() => setBurning(true)}
          title="Caesar's decree: burn the library and start fresh"
          variant="destructive"
        >
          Burn the library
        </Button>
      </header>
      {burnNote && <p className="memory-burn-note">{burnNote}</p>}
      {(error || conflict) && (
        <div className="memory-error" role="alert">
          {conflict ? t('conflict') : error === 'ambiguous_title' ? t('duplicate') : `${t('loadError')} (${error})`}{' '}
          <Button onClick={() => void refresh()} variant="text">
            {t('retry')}
          </Button>
        </div>
      )}
      <div className="memory-layout" data-mode={mode}>
        <aside aria-label={t('allNotes')} className="memory-list">
          <Input
            aria-label={t('search')}
            onChange={event => setQuery(event.target.value)}
            placeholder={t('search')}
            value={query}
          />
          <small aria-live="polite">
            {t('count')}: {roman(shown.length)}
            {loading ? ' …' : ''}
          </small>
          <div className="memory-note-list">
            {shown.map(note => (
              <button
                aria-current={draft.id === note.id ? 'page' : undefined}
                aria-label={`${t('notes')}: ${note.title}`}
                key={note.id}
                onClick={() => choose(note)}
                type="button"
              >
                <strong>{note.title}</strong>
                <small data-spqr-arabic="">{note.content.slice(0, 80)}</small>
              </button>
            ))}
          </div>
          <details className="memory-location">
            <summary>{t('location')}</summary>
            <code>{library?.directory}</code>
            <p>{t('agentHint')}</p>
          </details>
        </aside>
        <div className="memory-workspace">
          <div className="memory-toolbar">
            <Button
              onClick={() => setMode(mode === 'notes' ? 'split' : 'notes')}
              variant={mode === 'notes' ? 'secondary' : 'ghost'}
            >
              {t('notes')}
            </Button>
            <Button
              onClick={() => setMode(mode === 'graph' ? 'split' : 'graph')}
              variant={mode === 'graph' ? 'secondary' : 'ghost'}
            >
              {t('graph')}
            </Button>
            {hasDraft && (
              <span role="status">{saving ? t('saving') : dirty ? t('unsaved') : lastSaved ? t('saved') : ''}</span>
            )}
          </div>
          <div className="memory-panes">
            {mode !== 'graph' && (
              <div className="memory-editor">
                {!hasDraft && !notes.length ? (
                  <div className="memory-empty">
                    <h2>{t('emptyTitle')}</h2>
                    <p>{t('emptyBody')}</p>
                    <Button onClick={() => choose(undefined, t('newNote'))}>{t('newNote')}</Button>
                  </div>
                ) : !hasDraft ? (
                  <p>{t('selectNote')}</p>
                ) : (
                  <>
                    <Input
                      aria-label={t('titleField')}
                      disabled={saving}
                      maxLength={200}
                      onChange={event => {
                        setDraft({ ...draft, title: event.target.value })
                        setLastSaved(false)
                      }}
                      value={draft.title}
                    />
                    <div className="memory-toolbar">
                      <Button onClick={() => setPreview(!preview)} variant="ghost">
                        {t(preview ? 'edit' : 'preview')}
                      </Button>
                      <Button
                        disabled={saving || !draft.title.trim() || !dirty || conflict}
                        onClick={() => void save()}
                      >
                        {t('save')}
                      </Button>
                      {draft.id && (
                        <Button disabled={saving} onClick={() => setDeleting(true)} variant="text">
                          {t('delete')}
                        </Button>
                      )}
                    </div>
                    {preview ? (
                      <div className="memory-preview">
                        <CompactMarkdown text={draft.content} />
                      </div>
                    ) : (
                      <Textarea
                        aria-label={t('bodyField')}
                        disabled={saving}
                        onChange={event => {
                          setDraft({ ...draft, content: event.target.value })
                          setLastSaved(false)
                        }}
                        spellCheck
                        value={draft.content}
                      />
                    )}
                    <section className="memory-relations">
                      <h2>{t('links')}</h2>
                      {outgoing.length ? (
                        outgoing.map(title => (
                          <Button key={title} onClick={() => navigateLink(title)} variant="text">
                            {title}
                          </Button>
                        ))
                      ) : (
                        <p>{t('noLinks')}</p>
                      )}
                      <h2>{t('backlinks')}</h2>
                      {backlinks.length ? (
                        backlinks.map(note => (
                          <Button key={note.id} onClick={() => choose(note)} variant="text">
                            {note.title}
                          </Button>
                        ))
                      ) : (
                        <p>{t('noBacklinks')}</p>
                      )}
                    </section>
                  </>
                )}
              </div>
            )}
            {mode !== 'notes' && (
              <div className="memory-map">
                <MemoryGraph
                  copy={{
                    graphLabel: t('graphTitle'),
                    zoomIn: t('zoomIn'),
                    zoomOut: t('zoomOut'),
                    reset: t('reset'),
                    neighbors: t('neighbors'),
                    empty: t('noGraph'),
                    help: t('graphHint'),
                    canvasLabel: t('graphTitle'),
                    details: t('nodeList'),
                    missingSuffix: t('missing'),
                    count: (nodes, links) => `${t('count')}: ${roman(nodes)} · ${t('links')}: ${roman(links)}`,
                    missingLabel: title => `${title}: ${t('missing')}`,
                    openLabel: title => title
                  }}
                  notes={notes}
                  onSelect={selectGraph}
                  selectedId={draft.id ?? null}
                />
              </div>
            )}
          </div>
        </div>
      </div>
      <ConfirmDialog
        cancelLabel={t('cancel')}
        confirmLabel="Burn it down"
        description={
          backupBeforeBurn()
            ? 'Every note will be deleted. A backup of the whole library is written first, beside the library folder.'
            : 'Every note will be deleted for good. Backups are off in Settings, so this cannot be undone.'
        }
        destructive
        onClose={() => setBurning(false)}
        onConfirm={async () => {
          if (!api || !library) {return}

          try {
            const writeText = window.hermesDesktop?.writeTextFile
            const { backupPath } = await burnLibrary(api, library, { backup: backupBeforeBurn(), writeText })
            setBurnNote(backupPath ? `The library burned. Its ashes are kept at ${backupPath}` : 'The library burned.')
            choose()
          } catch (e) {
            setBurnNote(`The library did not burn: ${e instanceof Error ? e.message : String(e)}`)
          } finally {
            setBurning(false)
            void refresh()
          }
        }}
        open={burning}
        title="Burn the Library of Alexandria?"
      />
      <ConfirmDialog
        cancelLabel={t('cancel')}
        confirmLabel={t('delete')}
        destructive
        onClose={() => setDeleting(false)}
        onConfirm={remove}
        open={deleting}
        title={t('confirmDelete')}
      />
      <ConfirmDialog
        cancelLabel={t('cancel')}
        destructive
        dismissOnConfirm
        onClose={() => setPendingSelection(null)}
        onConfirm={() => {
          if (pendingSelection && !busy.current) {applySelection(pendingSelection)}
        }}
        open={pendingSelection !== null}
        title={t('discard')}
      />
    </section>
  )
}
