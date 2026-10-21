/**
 * App state. One zustand store; components subscribe with selectors
 * (`useApp(s => s.view)`). Mutations that talk to the backend live in
 * ./actions.ts; gateway event → state mapping lives in ./events.ts.
 */
import { create } from 'zustand'

import type { BackendConnection } from '@/lib/desktop'
import type { ClarifyQuestion, SessionLiveInfo, SessionRow, TranscriptMessage, Usage } from '@/lib/types'

export type View = 'chat' | 'skills' | 'tools' | 'cron' | 'profiles' | 'settings'

export type TimelineItem =
  | { kind: 'user'; id: string; text: string; attachments?: string[] }
  | { kind: 'assistant'; id: string; text: string; reasoning: string; streaming: boolean }
  | {
      kind: 'tool'
      id: string
      toolId: string
      name: string
      context?: string | null
      args?: Record<string, unknown> | null
      status: 'running' | 'done'
      progress?: string | null
      summary?: string | null
      resultText?: string | null
      diff?: string | null
      durationS?: number | null
    }
  | { kind: 'system'; id: string; text: string; level: 'info' | 'warn' | 'error' }

export interface Todo {
  id?: string
  content?: string
  status?: string
  [key: string]: unknown
}

export interface ChatState {
  /** Runtime id — what live events and prompt.submit key on. */
  id: string
  /** Durable id from state.db — what session.list returns. */
  storedId?: string | null
  title?: string
  info: SessionLiveInfo
  items: TimelineItem[]
  running: boolean
  status?: string
  todos: Todo[]
  usage?: Usage
  pendingAttachments: string[]
}

export type PendingPrompt =
  | { id: string; kind: 'approval'; sessionId?: string; command?: string; description?: string; choices: string[]; respond(r: { choice: string; all?: boolean }): void }
  | { id: string; kind: 'clarify'; sessionId?: string; questions: ClarifyQuestion[]; respond(r: { answers: Record<string, string | null>; outcome: 'submitted' | 'cancelled' }): void }
  | { id: string; kind: 'secret' | 'sudo'; sessionId?: string; label: string; respond(r: { value: string }): void }

export interface Toast {
  id: string
  text: string
  level: string
  detail?: string | null
}

export interface PreviewTab {
  url: string
  label?: string
}

export interface AppState {
  boot: { status: 'booting' | 'ready' | 'error'; error?: string }
  socket: 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed'
  connection?: BackendConnection
  /** null = the backend's launch/default profile. */
  profile: string | null
  view: View
  sessions: SessionRow[]
  sessionQuery: string
  activeId: string | null
  chats: Record<string, ChatState>
  prompts: PendingPrompt[]
  toasts: Toast[]
  previews: PreviewTab[]
  activePreview: number
  paletteOpen: boolean
  skin?: Record<string, unknown>
}

export const useApp = create<AppState>(() => ({
  boot: { status: 'booting' },
  socket: 'idle',
  profile: null,
  view: 'chat',
  sessions: [],
  sessionQuery: '',
  activeId: null,
  chats: {},
  prompts: [],
  toasts: [],
  previews: [],
  activePreview: 0,
  paletteOpen: false
}))

export const set = useApp.setState
export const get = useApp.getState

let seq = 0
export const uid = (p = 'i') => `${p}${Date.now().toString(36)}${(++seq).toString(36)}`

/** Immutably update one chat. No-op when the chat is unknown. */
export function patchChat(id: string, fn: (c: ChatState) => Partial<ChatState> | void) {
  set(s => {
    const c = s.chats[id]

    if (!c) {
      return s
    }

    const next = fn(c)

    return next ? { chats: { ...s.chats, [id]: { ...c, ...next } } } : s
  })
}

/** Resolve a runtime OR stored id to the runtime id of a chat we hold. */
export function chatIdFor(anyId: string | undefined | null): string | undefined {
  if (!anyId) {
    return undefined
  }

  const { chats } = get()

  if (chats[anyId]) {
    return anyId
  }

  return Object.values(chats).find(c => c.storedId === anyId)?.id
}

export function toast(text: string, level = 'info', detail?: string | null) {
  const t = { id: uid('t'), text, level, detail }
  set(s => ({ toasts: [...s.toasts, t] }))
  setTimeout(() => set(s => ({ toasts: s.toasts.filter(x => x.id !== t.id) })), level === 'error' ? 9000 : 4500)
}

function textOf(m: TranscriptMessage): string {
  if (typeof m.text === 'string') {
    return m.text
  }

  if (typeof m.content === 'string') {
    return m.content
  }

  if (Array.isArray(m.content)) {
    return m.content.map(p => (typeof p === 'string' ? p : (p as { text?: string })?.text ?? '')).join('')
  }

  return ''
}

/** Build a timeline from a stored transcript (session.create / resume). */
export function timelineFromTranscript(messages: TranscriptMessage[]): TimelineItem[] {
  const items: TimelineItem[] = []

  for (const m of messages) {
    const text = textOf(m)

    if (m.role === 'user') {
      items.push({ kind: 'user', id: uid(), text })
    } else if (m.role === 'assistant') {
      if (text || m.reasoning) {
        items.push({ kind: 'assistant', id: uid(), text, reasoning: m.reasoning ?? '', streaming: false })
      }
    } else if (m.role === 'tool') {
      items.push({
        kind: 'tool',
        id: uid(),
        toolId: m.tool_call_id ?? uid('tool'),
        name: m.name ?? 'tool',
        context: m.context,
        args: m.args,
        status: 'done',
        resultText: text
      })
    } else if (text) {
      items.push({ kind: 'system', id: uid(), text, level: 'info' })
    }
  }

  return items
}
