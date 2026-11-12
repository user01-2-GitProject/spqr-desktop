import './everyone-chat.css'

import { host } from '@hermes/plugin-sdk'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/**
 * The SPQR room: a durable group session, not a Bridge task fan-out.
 *
 * The transcript is the session's own. It is hydrated from the engine
 * (`session.resume`) and kept live from that session's gateway events
 * (`message.start` → `message.delta` → `message.complete`), which is the same
 * session RPC path the main chat screen reads. Nothing here invents a second
 * message store: the room survives a remount or an app restart because the
 * engine has it on disk, and this pane reattaches by stored session id.
 */

/** The gateway event envelope, narrowed to the fields a chat turn carries. */
interface ChatEvent {
  payload?: { message?: string; participants?: string[]; status?: string; text?: string }
  session_id?: string
  type: string
}

/** The plugin host surface this pane needs. Injectable so tests stay offline. */
export interface GroupChatTransport {
  onEvent: (type: string, handler: (event: ChatEvent) => void) => () => void
  request: <T>(method: string, params?: Record<string, unknown>) => Promise<T>
}

interface BrainOption {
  id: string
  label: string
}

interface TranscriptMessage {
  content: string
  id: string
  role: 'assistant' | 'user'
}

interface SessionMessage {
  content?: unknown
  id?: number | string
  role?: string
  row?: number
}

interface SessionView {
  info?: { participants?: string[] }
  messages?: SessionMessage[]
  session_id?: string
  stored_session_id?: string
}

/** One section of a saved round: a participant's heading and what it said. */
interface RoundSection {
  author: null | string
  failed: boolean
  text: string
}

const STORAGE_KEY = 'spqr.group-chat:v1'

/** The engine writes a bold heading line before each participant's answer. */
const HEADING = /^\*\*([A-Za-z0-9_.:-]+)\*\*$/

/** The engine's own wording when a participant did not answer. */
const FAILURE = /could not answer|is not available in this engine|is still answering/i

const gateway: GroupChatTransport = {
  onEvent: (type, handler) => host.onEvent(type, event => handler(event as unknown as ChatEvent)),
  request: <T,>(method: string, params: Record<string, unknown> = {}) => host.request<T>(method, params)
}

function messageOf(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

/** Text out of a session row, which is a string here and a part list elsewhere. */
function textOf(content: unknown): string {
  if (typeof content === 'string') {
    return content
  }

  if (Array.isArray(content)) {
    return content.map(part => (typeof part === 'string' ? part : textOf((part as { text?: unknown })?.text))).join('')
  }

  if (content && typeof content === 'object') {
    return textOf((content as { text?: unknown }).text)
  }

  return content == null ? '' : String(content)
}

/** Split a saved round into its participant sections. A plain answer has one. */
function splitRound(content: string): RoundSection[] {
  const sections: RoundSection[] = []
  let author: null | string = null
  let body: string[] = []

  const push = () => {
    const text = body.join('\n').replace(/^\n+|\n+$/g, '')
    body = []

    if (author !== null || text) {
      sections.push({ author, failed: FAILURE.test(text), text })
    }
  }

  for (const line of content.split('\n')) {
    const heading = line.trim().match(HEADING)

    if (heading) {
      push()
      author = heading[1]
    } else {
      body.push(line)
    }
  }

  push()

  return sections
}

function transcriptRow(row: SessionMessage, index: number): TranscriptMessage {
  return {
    content: textOf(row?.content),
    id: String(row?.row ?? row?.id ?? index),
    role: row?.role === 'user' ? 'user' : 'assistant'
  }
}

interface SavedRoom {
  participants: string[]
  storedSessionId: string
}

function readSavedRoom(storage: Storage | undefined): null | SavedRoom {
  try {
    const raw = storage?.getItem(STORAGE_KEY)

    if (!raw) {
      return null
    }

    const parsed = JSON.parse(raw) as Partial<SavedRoom>

    return {
      participants: Array.isArray(parsed.participants) ? parsed.participants.filter(id => typeof id === 'string') : [],
      storedSessionId: typeof parsed.storedSessionId === 'string' ? parsed.storedSessionId : ''
    }
  } catch {
    return null
  }
}

function saveRoom(storage: Storage | undefined, room: SavedRoom) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(room))
  } catch {
    /* Remembering the room is a convenience; the engine owns the transcript. */
  }
}

/** The engine's brains, as the model picker builds them. */
async function loadBrains(transport: GroupChatTransport): Promise<BrainOption[]> {
  const options = await transport.request<{ providers?: Array<{ name?: string; slug?: string }> }>('model.options', {})
  const providers = Array.isArray(options?.providers) ? options.providers : []

  return providers
    .map(provider => ({ id: String(provider.slug ?? ''), label: String(provider.name ?? provider.slug ?? '') }))
    .filter(brain => brain.id)
}

function Turn({ live = false, message }: { live?: boolean; message: TranscriptMessage }) {
  if (message.role === 'user') {
    return <article className="spqr-everyone-turn" data-role="user">{message.content}</article>
  }

  const sections = splitRound(message.content)

  if (!sections.length) {
    return <article className="spqr-everyone-turn" data-role="assistant"><span>{live ? '…' : ''}</span></article>
  }

  return (
    <article className="spqr-everyone-turn" data-role="assistant">
      {sections.map((section, index) => (
        <div className="spqr-everyone-said" data-failed={section.failed ? 'true' : 'false'} key={`${section.author ?? 'answer'}:${index}`}>
          {section.author && <b>{section.author}</b>}
          <span>{section.text}</span>
        </div>
      ))}
    </article>
  )
}

export function EveryoneChat({ storage, transport = gateway }: { storage?: Storage; transport?: GroupChatTransport } = {}) {
  const remembered = useMemo(() => {
    if (storage) {
      return storage
    }

    try {
      return window.localStorage
    } catch {
      return undefined
    }
  }, [storage])

  const [brains, setBrains] = useState<BrainOption[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [runtimeId, setRuntimeId] = useState<null | string>(null)
  const [storedId, setStoredId] = useState<null | string>(null)
  const [roster, setRoster] = useState<string[]>([])
  const [messages, setMessages] = useState<TranscriptMessage[]>([])
  const [streaming, setStreaming] = useState('')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Events name the runtime id the engine minted, so reads stay synchronous.
  const live = useRef<null | string>(null)

  const adopt = useCallback((view: SessionView, fallback: string[]) => {
    const members = Array.isArray(view.info?.participants) && view.info.participants.length ? view.info.participants : fallback
    const nextStored = view.stored_session_id ? String(view.stored_session_id) : ''

    live.current = view.session_id ? String(view.session_id) : null
    setRuntimeId(live.current)
    setStoredId(nextStored || null)
    setRoster(members)
    setSelected(members)
    setStreaming('')
    setMessages((view.messages ?? []).map(transcriptRow))

    if (nextStored) {
      saveRoom(remembered, { participants: members, storedSessionId: nextStored })
    }
  }, [remembered])

  // Reattach: the engine keeps the room across a remount and an app restart.
  useEffect(() => {
    let mounted = true

    live.current = null
    setLoading(true)

    void (async () => {
      const saved = readSavedRoom(remembered)
      let available: BrainOption[] = []

      try {
        available = await loadBrains(transport)
      } catch (reason) {
        if (mounted) {
          setError(messageOf(reason))
        }
      }

      if (!mounted) {
        return
      }

      setBrains(available)
      setSelected(saved && available.length ? saved.participants.filter(id => available.some(brain => brain.id === id)) : saved?.participants ?? [])

      if (saved?.storedSessionId) {
        try {
          const view = await transport.request<SessionView>('session.resume', { session_id: saved.storedSessionId })

          if (!mounted) {
            return
          }

          adopt(view, saved.participants)
          setLoading(false)

          return
        } catch {
          /* The engine no longer has this room: fall back to the picker. */
        }
      }

      if (mounted) {
        setLoading(false)
      }
    })()

    return () => {
      mounted = false
    }
  }, [adopt, remembered, transport])

  useEffect(() => {
    if (typeof transport.onEvent !== 'function') {
      return
    }

    const mine = (event: ChatEvent) => Boolean(live.current) && String(event.session_id ?? '') === live.current

    const offs = [
      transport.onEvent('message.start', event => {
        if (!mine(event)) {
          return
        }

        setBusy(true)
        setStreaming('')
        setError('')
      }),
      transport.onEvent('message.delta', event => {
        if (!mine(event)) {
          return
        }

        const piece = String(event.payload?.text ?? '')

        if (piece) {
          setStreaming(current => current + piece)
        }
      }),
      // Terminal frame for the whole round, partial failures included. The
      // engine emits `error` first when a participant fails, so it cannot be
      // the end of a turn.
      transport.onEvent('message.complete', event => {
        if (!mine(event)) {
          return
        }

        const content = String(event.payload?.text ?? '')

        setStreaming('')
        setBusy(false)

        if (content) {
          setMessages(current => [...current, { content, id: `turn-${current.length}`, role: 'assistant' }])
        }
      }),
      transport.onEvent('error', event => {
        if (!mine(event)) {
          return
        }

        setError(String(event.payload?.message ?? 'A participant could not answer.'))
      })
    ]

    return () => {
      for (const off of offs) {
        off()
      }
    }
  }, [transport])

  const createRoom = async (): Promise<string> => {
    const created = await transport.request<SessionView>('session.create', { kind: 'group', participants: selected })
    const id = created.session_id ? String(created.session_id) : ''

    if (!id) {
      throw new Error('The engine did not return a session id')
    }

    adopt(created, selected)

    return id
  }

  const send = async () => {
    const text = draft.trim()

    if (!text || busy || loading) {
      return
    }

    if (!runtimeId && !selected.length) {
      setError('Choose at least one participant.')

      return
    }

    setDraft('')
    setError('')
    setBusy(true)

    try {
      const sessionId = runtimeId ?? (await createRoom())

      await transport.request('prompt.submit', { session_id: sessionId, text })
    } catch (reason) {
      setBusy(false)
      setError(messageOf(reason))
    }
  }

  const toggle = (id: string) => {
    if (busy) {
      return
    }

    const next = selected.includes(id) ? selected.filter(other => other !== id) : [...selected, id]

    setSelected(next)
    saveRoom(remembered, { participants: next, storedSessionId: storedId ?? '' })
  }

  /** Leave this room in place and open a fresh one; the old transcript stays in Sessions. */
  const startOver = () => {
    if (busy) {
      return
    }

    live.current = null
    setRuntimeId(null)
    setStoredId(null)
    setRoster([])
    setMessages([])
    setStreaming('')
    setError('')
    saveRoom(remembered, { participants: selected, storedSessionId: '' })
  }

  const members = roster.length ? roster : selected
  const canSend = !busy && !loading && Boolean(draft.trim()) && (runtimeId ? true : selected.length > 0)

  return (
    <section aria-label="Group chat" className="spqr-everyone-chat">
      <header>
        <strong>Group chat</strong>
        <span>{busy ? 'Answering…' : members.length ? members.join(' · ') : error || (loading ? 'Opening the room…' : 'No participants')}</span>
      </header>

      {!runtimeId && (
        <fieldset className="spqr-everyone-chat-brains" disabled={busy}>
          <legend>Who answers</legend>
          {brains.length ? brains.map(brain => (
            <label key={brain.id}>
              <input checked={selected.includes(brain.id)} onChange={() => toggle(brain.id)} type="checkbox" />
              {brain.label}
            </label>
          )) : <p>{loading ? 'Reading the engine…' : 'No brains are available.'}</p>}
          {!selected.length && <p className="spqr-everyone-chat-hint">Pick at least one brain.</p>}
        </fieldset>
      )}

      <div aria-live="polite" className="spqr-everyone-log">
        {!messages.length && !streaming && (
          <p>{loading ? 'Opening the room…' : runtimeId ? 'This room has no transcript yet.' : 'Every participant answers each message here.'}</p>
        )}
        {messages.map((message, index) => <Turn key={message.id || index} message={message} />)}
        {streaming && <Turn live message={{ content: streaming, id: 'live', role: 'assistant' }} />}
      </div>

      {error && <p className="spqr-everyone-chat-error" role="alert">{error}</p>}

      <form onSubmit={event => { event.preventDefault(); void send() }}>
        <label className="spqr-everyone-chat-label" htmlFor="spqr-everyone-input">Message everyone</label>
        <textarea
          id="spqr-everyone-input"
          onChange={event => setDraft(event.target.value)}
          placeholder="Message everyone…"
          rows={2}
          value={draft}
        />
        <div className="spqr-everyone-chat-actions">
          <button disabled={!canSend} type="submit">{busy ? 'Answering…' : 'Send'}</button>
          {runtimeId && (
            <button
              disabled={busy}
              onClick={startOver}
              title="Open a fresh room. This transcript stays in Sessions."
              type="button"
            >
              New group
            </button>
          )}
        </div>
      </form>
    </section>
  )
}
