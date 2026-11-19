/**
 * Forum helpers shared by the message board (board.ts): @mention parsing, the
 * remembered recipient chips, and the pre-board chat transcript, which board.ts
 * migrates into the "General" topic.
 */

export const IMPERATOR = 'imperator'
export const FORUM_TRANSCRIPT_KEY = 'spqr:forum:transcript:v1'
export const FORUM_RECIPIENTS_KEY = 'spqr:forum:recipients:v1'

export interface ForumMessage {
  id: string
  author: string
  /** 'you' | 'agent' | 'imperator' */
  kind: 'you' | 'agent' | 'imperator'
  text: string
  state: 'sent' | 'pending' | 'done' | 'failed'
  at: number
}

function load<T>(key: string, fallback: T, check: (value: unknown) => value is T): T {
  try {
    const raw = localStorage.getItem(key)
    const value: unknown = raw ? JSON.parse(raw) : null

    return check(value) ? value : fallback
  } catch {
    return fallback
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* Remembering the Forum is a convenience only. */
  }
}

const isMessages = (value: unknown): value is ForumMessage[] => Array.isArray(value)
  && value.every(item => item && typeof item === 'object' && typeof item.text === 'string' && typeof item.author === 'string')
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')

/** The pre-board chat transcript; a reply still pending when SPQR closed never arrives, so say so. */
export function loadForumTranscript(): ForumMessage[] {
  return load(FORUM_TRANSCRIPT_KEY, [], isMessages).map(message => message.state === 'pending'
    ? { ...message, state: 'failed' as const, text: 'No reply: SPQR closed before it came back. The task may still be in the Praetorium jobs.' }
    : message)
}

export function loadForumRecipients(): string[] {
  return load(FORUM_RECIPIENTS_KEY, [IMPERATOR], isStrings)
}

export function saveForumRecipients(ids: string[]) {
  save(FORUM_RECIPIENTS_KEY, ids)
}

/** `@codex` style mentions of known agent ids (and `@imperator`). */
export function mentionedRecipients(text: string, known: readonly string[]): string[] {
  const byLower = new Map(known.map(id => [id.toLowerCase(), id]))
  const found: string[] = []

  for (const match of text.matchAll(/(^|[^\w@])@([\w.-]+)/g)) {
    const id = byLower.get(match[2]!.toLowerCase().replace(/[.,;:!?]+$/, ''))

    if (id && !found.includes(id)) {found.push(id)}
  }

  return found
}
