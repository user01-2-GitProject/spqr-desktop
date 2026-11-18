/**
 * The Forum (group chat): Jimmy addresses chosen agents, or the Imperator,
 * not every agent in turn. Each message costs at most MAX_FORUM_AGENTS agent
 * tasks (plus one Workflow delegation for the Imperator), and every task goes
 * through the shared SPQR task list so it shows in the Bridge and Colosseum.
 */
import { atom } from 'nanostores'

/** Direct agents one message may reach. The Bridge also caps rounds per agent. */
export const MAX_FORUM_AGENTS = 3
/** Earlier messages an agent is shown, newest last. */
export const FORUM_HISTORY_TURNS = 12
/** Characters of conversation an agent is shown. The Bridge refuses a context over
 *  20,000 characters, and the Imperator's context also carries persona and reports. */
export const FORUM_HISTORY_CHARS = 8_000
const TURN_CHARS = 2_000
export const IMPERATOR = 'imperator'
export const FORUM_TRANSCRIPT_KEY = 'spqr:forum:transcript:v1'
export const FORUM_RECIPIENTS_KEY = 'spqr:forum:recipients:v1'
const MAX_KEPT = 200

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

/** A reply still pending when SPQR closed never arrives here; say so. */
export function loadForumTranscript(): ForumMessage[] {
  return load(FORUM_TRANSCRIPT_KEY, [], isMessages).map(message => message.state === 'pending'
    ? { ...message, state: 'failed' as const, text: 'No reply: SPQR closed before it came back. The task may still be in the Bridge jobs.' }
    : message)
}

export const $forumTranscript = atom<ForumMessage[]>(loadForumTranscript())

export function updateForumTranscript(update: (current: ForumMessage[]) => ForumMessage[]) {
  const next = update($forumTranscript.get()).slice(-MAX_KEPT)
  $forumTranscript.set(next)
  save(FORUM_TRANSCRIPT_KEY, next)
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

export interface ForumPlan {
  imperator: boolean
  agents: string[]
  /** Agents left out because of the per-message cap. */
  dropped: string[]
}

/**
 * Who a message goes to: mentions, if the message has any, otherwise the
 * selected recipients. Unknown or unavailable ids are skipped.
 */
export function planForumMessage(text: string, selected: readonly string[], available: readonly string[], imperatorReady: boolean): ForumPlan {
  const mentions = mentionedRecipients(text, [IMPERATOR, ...available])
  const wanted = mentions.length ? mentions : selected
  const imperator = imperatorReady && wanted.includes(IMPERATOR)
  const agents = wanted.filter(id => id !== IMPERATOR && available.includes(id))

  return { imperator, agents: agents.slice(0, MAX_FORUM_AGENTS), dropped: agents.slice(MAX_FORUM_AGENTS) }
}

/** What an agent is told: who it is, and the recent conversation. */
export function forumContext(self: string, history: readonly ForumMessage[]): string {
  const turns: string[] = []
  let used = 0

  for (const message of history.filter(item => item.state === 'sent' || item.state === 'done').slice(-FORUM_HISTORY_TURNS).reverse()) {
    const text = message.text.length > TURN_CHARS ? `${message.text.slice(0, TURN_CHARS)} […]` : message.text
    const turn = `${message.author}: ${text}`

    if (used + turn.length > FORUM_HISTORY_CHARS) {break}
    turns.unshift(turn)
    used += turn.length + 2
  }

  return [
    `You are ${self}, taking part in the SPQR Forum: a group chat between Jimmy and his agents.`,
    'Reply to Jimmy\'s latest message as yourself, directly and briefly. Do not speak for the other agents.',
    turns.length ? `The conversation so far:\n${turns.join('\n\n')}` : ''
  ].filter(Boolean).join('\n\n')
}

export function forumMessageId(): string {
  return `forum-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}
