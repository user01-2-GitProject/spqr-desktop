/**
 * The Forum as a message board (design: docs/superpowers/specs/2026-11-17-forum-board-design.md).
 * Topics hold posts that stay up. An agent is woken only when addressed (Buzz-style);
 * everyone else is notified through read markers: Jimmy by unread dots and counts,
 * agents by an "unread" digest at the top of their next turn.
 */
import { atom } from 'nanostores'

import { IMPERATOR, loadForumTranscript, mentionedRecipients } from './forum'

export const FORUM_BOARD_KEY = 'spqr:forum:board:v1'
/** Agents a post wakes from the chips when it @mentions nobody. */
export const CHIP_WAKE_MAX = 3
/** Agent-woken turns per post by Jimmy before the topic waits for him. */
export const AGENT_WAKE_MAX = 4
/** Finished posts an agent is sent inline; the topic file has the rest. */
export const INLINE_POSTS = 6
export const POST_CHARS = 2_000
export const MAX_POSTS_PER_TOPIC = 300
/** Jimmy's reader id for read markers. */
export const JIMMY = 'jimmy'
const EVERYONE = ['everyone', 'all']
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/

export interface ForumPost {
  id: string
  author: string
  kind: 'you' | 'agent' | 'imperator' | 'system'
  text: string
  state: 'sent' | 'pending' | 'done' | 'failed'
  at: number
  /** Bridge task behind a pending agent post, for resuming after a restart. */
  taskId?: string
  slot?: string
}

export interface ForumTopic {
  id: string
  slug: string
  title: string
  posts: ForumPost[]
  updatedAt: number
}

export interface ForumBoard {
  topics: ForumTopic[]
  /** reader → topicId → time of the newest post they have seen. */
  readBy: Record<string, Record<string, number>>
}

const finished = (post: ForumPost) => post.state === 'sent' || post.state === 'done'

export function topicSlug(title: string, taken: readonly string[]): string {
  const base = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56).replace(/-+$/, '') || 'topic'
  let slug = base
  for (let n = 2; taken.includes(slug); n++) {slug = `${base}-${n}`}

  return SLUG.test(slug) ? slug : 'topic'
}

export function newTopic(title: string, taken: readonly string[], now = Date.now()): ForumTopic {
  const slug = topicSlug(title, taken)

  return { id: `topic-${slug}-${now.toString(36)}`, slug, title: title.trim() || 'Untitled', posts: [], updatedAt: now }
}

function generalTopic(posts: ForumPost[] = []): ForumTopic {
  return { id: 'topic-general', slug: 'general', title: 'General', posts, updatedAt: posts.at(-1)?.at ?? 0 }
}

function isBoard(value: unknown): value is ForumBoard {
  const board = value as ForumBoard

  return Boolean(board && Array.isArray(board.topics) && board.readBy && typeof board.readBy === 'object'
    && board.topics.every(t => t && typeof t.id === 'string' && typeof t.slug === 'string' && SLUG.test(t.slug) && Array.isArray(t.posts)))
}

/** A pending post without a Bridge task can never be resumed: say so. */
function settleUnresumable(board: ForumBoard): ForumBoard {
  return {
    ...board,
    topics: board.topics.map(t => ({
      ...t,
      posts: t.posts.map(p => p.state === 'pending' && !p.taskId
        ? { ...p, state: 'failed' as const, text: 'No reply: SPQR closed before it came back. The task may still be in the Bridge jobs.' }
        : p)
    }))
  }
}

export function loadForumBoard(): ForumBoard {
  try {
    const raw = localStorage.getItem(FORUM_BOARD_KEY)

    if (raw) {
      const value: unknown = JSON.parse(raw)

      if (isBoard(value)) {return settleUnresumable(value)}
    }
  } catch {
    /* fall through to a fresh board */
  }

  const legacy = loadForumTranscript().map<ForumPost>(m => ({ ...m }))

  return { topics: [generalTopic(legacy)], readBy: {} }
}

export const $forumBoard = atom<ForumBoard>(loadForumBoard())

export function updateForumBoard(update: (board: ForumBoard) => ForumBoard) {
  const next = update($forumBoard.get())
  const bounded = { ...next, topics: next.topics.map(t => ({ ...t, posts: t.posts.slice(-MAX_POSTS_PER_TOPIC) })) }
  $forumBoard.set(bounded)

  try {
    localStorage.setItem(FORUM_BOARD_KEY, JSON.stringify(bounded))
  } catch {
    /* Remembering the board is a convenience; the topic files are the record. */
  }
}

export function wakeList(text: string, selected: readonly string[], available: readonly string[], imperatorReady: boolean) {
  const mentions = mentionedRecipients(text, [IMPERATOR, ...EVERYONE, ...available])

  if (mentions.some(id => EVERYONE.includes(id))) {
    return { imperator: imperatorReady && mentions.includes(IMPERATOR), agents: [...available] }
  }

  if (mentions.length) {
    return { imperator: imperatorReady && mentions.includes(IMPERATOR), agents: mentions.filter(id => available.includes(id)) }
  }

  return {
    imperator: imperatorReady && selected.includes(IMPERATOR),
    agents: selected.filter(id => available.includes(id)).slice(0, CHIP_WAKE_MAX)
  }
}

/** Agents an agent's reply wakes: the ones it @mentions by name, never itself or @everyone. */
export function agentWakes(reply: string, self: string, available: readonly string[]): string[] {
  return mentionedRecipients(reply, available).filter(id => id !== self)
}

const clip = (text: string) => text.length > POST_CHARS ? `${text.slice(0, POST_CHARS)} […]` : text

export function markRead(board: ForumBoard, reader: string, topicId: string, at: number): ForumBoard {
  const mine = board.readBy[reader] ?? {}

  if ((mine[topicId] ?? 0) >= at) {return board}

  return { ...board, readBy: { ...board.readBy, [reader]: { ...mine, [topicId]: at } } }
}

const unreadPosts = (board: ForumBoard, reader: string, t: ForumTopic, self: string) =>
  t.posts.filter(p => finished(p) && p.at > (board.readBy[reader]?.[t.id] ?? 0) && p.author !== self)

export function unreadDigest(reader: string, board: ForumBoard, exceptTopicId: string): string {
  const lines = board.topics
    .filter(t => t.id !== exceptTopicId)
    .flatMap(t => {
      const fresh = unreadPosts(board, reader, t, reader)

      return fresh.length ? [`- "${t.title}" (${t.slug}.md), ${fresh.length} new; latest ${fresh.at(-1)!.author}: ${clip(fresh.at(-1)!.text).slice(0, 200)}`] : []
    })

  return lines.length ? ['New on the Forum since you last looked:', ...lines].join('\n') : ''
}

export function forumUnreadCount(board: ForumBoard): number {
  return board.topics.reduce((sum, t) => sum + unreadPosts(board, JIMMY, t, 'Jimmy').filter(p => p.kind !== 'you').length, 0)
}

export function topicUnread(board: ForumBoard, t: ForumTopic): boolean {
  return unreadPosts(board, JIMMY, t, 'Jimmy').some(p => p.kind !== 'you')
}

export function agentContext(agent: string, t: ForumTopic, board: ForumBoard): string {
  const recent = t.posts.filter(finished).slice(-INLINE_POSTS).map(p => `${p.author}: ${clip(p.text)}`)

  return [
    `You are ${agent}, taking part in the SPQR Forum, a message board shared by Jimmy and his agents. Topic: "${t.title}".`,
    unreadDigest(agent, board, t.id),
    recent.length ? `Latest posts in this topic:\n${recent.join('\n\n')}` : '',
    `The whole topic is the file ${t.slug}.md in your workspace (the Forum folder); reread it if you need earlier posts. The Forum is read-only to you: answer in your reply, do not write files. To ask another agent, @mention them.`,
    'Reply to the latest post addressed to you, as yourself, directly and briefly. Do not speak for the other agents.'
  ].filter(Boolean).join('\n\n')
}

export function topicMarkdown(t: ForumTopic): string {
  const posts = t.posts.filter(finished).map(p => `**${p.author}** (${new Date(p.at).toISOString()}): ${p.text}`)

  return `# ${t.title}\n\n${posts.join('\n\n')}\n`
}
