/**
 * Turns a post by Jimmy into Bridge turns, one agent at a time (Buzz-style wake on
 * mention). A reply that @mentions another agent wakes it next, up to AGENT_WAKE_MAX
 * per post. One chain per topic: a new post or Stop ends the old chain after its
 * current turn, and the new chain waits for that turn so agents never overlap.
 */
import { atom } from 'nanostores'

import { startSpqrTask } from '../bridge/tasks'
import type { BridgeApi } from '../bridge/types'
import { ACTION_ROOMS } from '../game/duty'
import { bridgeErrorText, TASK_WAIT_LIMIT_MS, TaskStillRunning, taskOutcome, waitForBridgeTask } from '../workflow/runtime'
import {
  $forumBoard,
  AGENT_WAKE_MAX,
  agentContext,
  agentWakes,
  clipPost,
  type ForumPost,
  type ForumTopic,
  JIMMY,
  markOthersRead,
  markRead,
  topicMarkdown,
  updateForumBoard,
  wakeList
} from './board'
import { IMPERATOR } from './forum'

/** Agents talking in the Forum stand on the Podium (the senatorial terrace). */
const FORUM_ROOM = ACTION_ROOMS['convene-curia']
const unreachableLine = 'The Bridge could not be reached; this reply will be collected when SPQR next starts'
export const FORGOTTEN_LINE = 'No reply: the Bridge no longer has this task.'
export const CAP_LINE = `Agents have replied ${AGENT_WAKE_MAX} times; waiting for you.`

export interface RunnerDeps {
  api: BridgeApi
  /** The Forum workspace (BridgeStatus.forumWorkspace). */
  workspace: string
  available: string[]
  /** The Imperator, when the Workflow Legatus position holds an available agent. */
  imperator: null | { label: string; ask(task: string, context: string): Promise<{ ok: boolean; text: string }> }
  onAgentPost?: (topic: ForumTopic, post: ForumPost) => void
  /** How long a turn waits before the chain moves on and the reply is watched in the background. */
  waitLimitMs?: number
}

/** topicId → the agent replying right now. */
export const $runningTopics = atom<Record<string, string>>({})
const generations = new Map<string, number>()
const tails = new Map<string, Promise<void>>()
/** topicId → generation of the newest chain started (Stop does not start one). */
const newest = new Map<string, number>()
/** topicId → wakes a superseded chain had not reached; the next chain answers them too. */
const leftovers = new Map<string, Turn[]>()

let ids = 0
const postId = () => `post-${Date.now().toString(36)}-${(++ids).toString(36)}`

const topicById = (topicId: string) => $forumBoard.get().topics.find(t => t.id === topicId)

function editTopic(topicId: string, edit: (topic: ForumTopic) => ForumTopic) {
  updateForumBoard(board => ({ ...board, topics: board.topics.map(t => t.id === topicId ? edit(t) : t) }))
}

function append(topicId: string, post: ForumPost) {
  editTopic(topicId, t => ({ ...t, posts: [...t.posts, post], updatedAt: post.at }))
}

function patch(topicId: string, id: string, change: Partial<ForumPost>) {
  editTopic(topicId, t => ({ ...t, posts: t.posts.map(p => p.id === id ? { ...p, ...change } : p) }))
}

/** A finished reply moves to the end of the topic: posts read in the order they landed. */
function land(topicId: string, id: string, change: Partial<ForumPost>): ForumPost | undefined {
  const at = Date.now()
  let landed: ForumPost | undefined
  editTopic(topicId, t => {
    const found = t.posts.find(p => p.id === id)

    if (!found) {return t}
    landed = { ...found, ...change, at }

    return { ...t, posts: [...t.posts.filter(p => p.id !== id), landed], updatedAt: at }
  })

  return landed
}

function setRunning(topicId: string, agent: string | null) {
  const { [topicId]: _, ...rest } = $runningTopics.get()
  $runningTopics.set(agent ? { ...rest, [topicId]: agent } : rest)
}

async function mirror(api: BridgeApi, topicId: string) {
  const topic = topicById(topicId)

  if (!topic) {return}

  try {
    await api.writeForumTopic({ slug: topic.slug, markdown: topicMarkdown(topic) })
  } catch (error) {
    console.warn('[spqr forum] could not write the topic file', error)
  }
}

interface Turn { who: string; task: string }

const outcomeChange = (outcome: { ok: boolean; text: string }): Partial<ForumPost> =>
  outcome.ok ? { text: outcome.text, state: 'done' } : { text: `Could not answer: ${outcome.text}`, state: 'failed' }

/** Land a reply: move it to the end, mark the author's read marker, mirror the file, announce it. */
async function finish(api: BridgeApi, topicId: string, postIdToLand: string, change: Partial<ForumPost>, onAgentPost?: RunnerDeps['onAgentPost']) {
  const landed = land(topicId, postIdToLand, change)

  if (!landed) {return}
  updateForumBoard(board => markRead(board, landed.author, topicId, landed.at))
  await mirror(api, topicId)

  if (landed.state === 'done') {onAgentPost?.(topicById(topicId)!, landed)}
}

/** Keep waiting for a slow Bridge task until it ends, then land its reply. An unreachable
 *  Bridge leaves the post pending (resumed on the next launch); a forgotten task fails it. */
async function watchTask(api: BridgeApi, topicId: string, post: Pick<ForumPost, 'id' | 'slot' | 'taskId'>, onAgentPost?: RunnerDeps['onAgentPost']) {
  for (;;) {
    try {
      await finish(api, topicId, post.id, outcomeChange(taskOutcome(await waitForBridgeTask(api, post.slot!, post.taskId!))), onAgentPost)
      return
    } catch (error) {
      if (error instanceof TaskStillRunning) {continue}

      const reason = bridgeErrorText(error)

      if (reason.includes('unknown_task')) {
        await finish(api, topicId, post.id, { text: FORGOTTEN_LINE, state: 'failed' })
      } else {
        // Keep it pending (with its task id) so the next launch can still collect the reply.
        console.warn('[spqr forum] could not reach the Bridge for a pending reply', error)
        patch(topicId, post.id, { text: `${unreachableLine} (${reason})` })
      }

      return
    }
  }
}

async function runTurn(deps: RunnerDeps, topicId: string, turn: Turn): Promise<{ ok: boolean; text: string; author: string; stillRunning?: boolean }> {
  const imperator = turn.who === IMPERATOR
  const author = imperator ? deps.imperator!.label : turn.who
  const pending: ForumPost = {
    id: postId(),
    author,
    kind: imperator ? 'imperator' : 'agent',
    text: imperator ? 'Delegating along the Workflow…' : `${turn.who} is replying…`,
    state: 'pending',
    at: Date.now()
  }
  const context = agentContext(author, topicById(topicId)!, $forumBoard.get())
  // The digest of other topics is in this context now: don't repeat it next turn.
  updateForumBoard(board => markOthersRead(board, author, topicId))
  append(topicId, pending)
  setRunning(topicId, author)
  let outcome: { ok: boolean; text: string }

  try {
    if (imperator) {
      outcome = await deps.imperator!.ask(turn.task, context)
    } else {
      const started = await startSpqrTask(deps.api, { agent_id: turn.who, task: turn.task, workspace: deps.workspace, context, access: 'read_only' }, FORUM_ROOM)
      const task = { id: pending.id, taskId: started.view.task_id, slot: started.job.slot }
      patch(topicId, pending.id, { taskId: task.taskId, slot: task.slot })

      try {
        outcome = taskOutcome(await waitForBridgeTask(deps.api, task.slot, task.taskId, deps.waitLimitMs ?? TASK_WAIT_LIMIT_MS))
      } catch (error) {
        if (!(error instanceof TaskStillRunning)) {throw error}
        // Slow is fine: the reply lands whenever the task ends; the chain moves on.
        void watchTask(deps.api, topicId, task, deps.onAgentPost)

        return { ok: false, text: error.message, author, stillRunning: true }
      }
    }
  } catch (error) {
    outcome = { ok: false, text: bridgeErrorText(error) }
  }

  await finish(deps.api, topicId, pending.id, outcomeChange(outcome), deps.onAgentPost)

  return { ...outcome, author }
}

/** Post Jimmy's message to a topic and wake whoever it addresses. */
export async function postToTopic(deps: RunnerDeps, topicId: string, text: string, selected: readonly string[]): Promise<void> {
  const generation = (generations.get(topicId) ?? 0) + 1
  generations.set(topicId, generation)
  newest.set(topicId, generation)
  const current = () => generations.get(topicId) === generation
  const mine: ForumPost = { id: postId(), author: 'Jimmy', kind: 'you', text, state: 'sent', at: Date.now() }
  append(topicId, mine)
  updateForumBoard(board => markRead(board, JIMMY, topicId, mine.at))

  const previous = tails.get(topicId) ?? Promise.resolve()
  const chain = previous.then(async () => {
    await mirror(deps.api, topicId)
    const plan = wakeList(text, selected, deps.available, Boolean(deps.imperator))
    const planned: Turn[] = [
      ...(plan.imperator ? [{ who: IMPERATOR, task: text }] : []),
      ...plan.agents.map(who => ({ who, task: text }))
    ]
    const carried = (leftovers.get(topicId) ?? []).filter(turn => !planned.some(p => p.who === turn.who))
    leftovers.delete(topicId)
    const queue: Turn[] = [...planned, ...carried]
    const failed = new Set<string>()
    let woken = 0

    while (queue.length && current()) {
      const turn = queue.shift()!

      if (failed.has(turn.who)) {continue}
      const result = await runTurn(deps, topicId, turn)

      if (!result.ok) {
        failed.add(turn.who)
        continue
      }

      if (!current()) {break}

      for (const who of agentWakes(result.text, turn.who, deps.available)) {
        if (failed.has(who) || queue.some(q => q.who === who)) {continue}

        if (woken >= AGENT_WAKE_MAX) {
          append(topicId, { id: postId(), author: 'Forum', kind: 'system', text: CAP_LINE, state: 'done', at: Date.now() })
          await mirror(deps.api, topicId)
          queue.length = 0
          break
        }
        woken++
        queue.push({ who, task: `${result.author} wrote: ${clipPost(result.text)}` })
      }
    }

    // Superseded by a newer post (not stopped): hand the agents not yet reached to the next chain.
    if (!current() && newest.get(topicId) !== generation && queue.length) {leftovers.set(topicId, [...queue, ...(leftovers.get(topicId) ?? [])])}
  }).finally(() => {
    if (newest.get(topicId) === generation) {setRunning(topicId, null)}
  })
  tails.set(topicId, chain.catch(() => undefined))

  return chain
}

/** End the topic's chain after the current turn and drop the wakes it had queued. */
export function stopTopic(topicId: string) {
  generations.set(topicId, (generations.get(topicId) ?? 0) + 1)
  leftovers.delete(topicId)
}


/** Fill in replies that were still pending when SPQR closed. A task still running is
 *  waited for; a Bridge that is unreachable leaves the post pending for next time. */
export async function resumePendingPosts(api: BridgeApi): Promise<void> {
  const pending = $forumBoard.get().topics.flatMap(t => t.posts
    .filter(p => p.state === 'pending' && p.taskId && p.slot)
    .map(p => ({ topicId: t.id, post: p })))

  await Promise.all(pending.map(({ topicId, post }) => watchTask(api, topicId, post)))
}
