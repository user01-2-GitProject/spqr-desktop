import './forum-board.css'

import { Tip } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'
import { useEffect, useRef, useState } from 'react'

import { loadBridgeBots } from '../bridge/bots'
import { EMPEROR_EVENT, loadEmperor } from '../bridge/emperors'
import { agentChoiceLabel, agentProblem, useSpqrRoster } from '../bridge/roster'
import type { BridgeApi } from '../bridge/types'
import { DELEGATOR_ID } from '../workflow/delegation'
import { delegateThroughBridge } from '../workflow/runtime'
import { $workflowLayout } from '../workflow/store'

import { $forumBoard, $forumSaveError, EVERYONE, type ForumPost, type ForumTopic, JIMMY, markRead, newTopic, topicUnread, updateForumBoard, wakeList } from './board'
import { $runningTopics, postToTopic, resumePendingPosts, type RunnerDeps, stopTopic } from './board-runner'
import { $everyoneChatDraft } from './everyone-draft'
import { recordEveryoneMessage } from './everyone-metrics'
import { IMPERATOR, loadForumRecipients, mentionedRecipients, saveForumRecipients } from './forum'

let resumed = false

/** Desktop notification for an agent post Jimmy is not looking at: the Forum is hidden or SPQR is in the background. */
function notifyPost(topic: ForumTopic, post: ForumPost, forumVisible: boolean) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || (forumVisible && document.hasFocus())) {return}
  new Notification(`Forum · ${topic.title}`, { body: `${post.author}: ${post.text.slice(0, 120)}` })
}

interface ForumBoardProps {
  api?: BridgeApi
  /** Whether the Forum window is on screen; the pane stays mounted while hidden. */
  visible?: boolean
}

/** The Forum: a message board. Posts stay up; addressed agents answer one at a time. */
export function ForumBoard({ api = window.spqrDesktop?.bridge, visible = true }: ForumBoardProps = {}) {
  const roster = useSpqrRoster(api)
  const layout = useStore($workflowLayout)
  const board = useStore($forumBoard)
  const running = useStore($runningTopics)
  const draft = useStore($everyoneChatDraft)
  const saveError = useStore($forumSaveError)
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const [openId, setOpenId] = useState(() => board.topics[0]?.id ?? '')
  const [title, setTitle] = useState('')
  const [selected, setSelected] = useState<string[]>(loadForumRecipients)
  const [emperor, setEmperor] = useState(loadEmperor)
  const logEnd = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const refresh = () => setEmperor(loadEmperor())
    window.addEventListener(EMPEROR_EVENT, refresh)
    return () => window.removeEventListener(EMPEROR_EVENT, refresh)
  }, [])

  useEffect(() => {
    if (api && !resumed) {
      resumed = true
      void resumePendingPosts(api)
    }
  }, [api])

  const topic = board.topics.find(t => t.id === openId) ?? board.topics[0]
  const newestAt = topic?.posts.at(-1)?.at ?? 0

  // Reading a topic marks it read, but only while the Forum is on screen and SPQR has focus;
  // coming back to SPQR acknowledges what arrived meanwhile.
  const [focused, setFocused] = useState(() => document.hasFocus())
  useEffect(() => {
    const refresh = () => setFocused(document.hasFocus())
    window.addEventListener('focus', refresh)
    window.addEventListener('blur', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('blur', refresh)
    }
  }, [])

  useEffect(() => {
    if (visible && focused && document.hasFocus() && topic && newestAt) {updateForumBoard(b => markRead(b, JIMMY, topic.id, newestAt))}
    logEnd.current?.scrollIntoView?.({ block: 'end' })
  }, [topic?.id, newestAt, visible, focused])

  const available = roster.agents.filter(agent => agent.enabled).map(agent => agent.id)
  const workspace = roster.status?.forumWorkspace ?? ''
  const legatus = layout.positions[DELEGATOR_ID]?.occupant
  const imperatorReady = Boolean(legatus && available.includes(legatus.agentId))
  const legatusAgent = roster.agents.find(agent => agent.id === legatus?.agentId)
  const plan = wakeList(draft, selected, available, imperatorReady)
  const everyone = mentionedRecipients(draft, EVERYONE).length > 0
  const named = everyone ? [] : wakeList(draft, selected, roster.agents.map(agent => agent.id), false).agents
  const asleep = roster.agents.filter(agent => !agent.enabled && named.includes(agent.id))
  const wakes = [plan.imperator ? 'the Imperator' : '', ...plan.agents].filter(Boolean)
  const replying = topic ? running[topic.id] : undefined

  const toggle = (id: string) => {
    const next = selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id]
    setSelected(next)
    saveForumRecipients(next)
  }

  const startTopic = () => {
    if (!title.trim()) {return}
    const created = newTopic(title, board.topics.map(t => t.slug))
    updateForumBoard(b => ({ ...b, topics: [...b.topics, created] }))
    setOpenId(created.id)
    setTitle('')
  }

  const send = () => {
    const text = draft.trim()

    if (!api || !topic || !text || !workspace || !wakes.length) {return}

    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {void Notification.requestPermission()}
    const deps: RunnerDeps = {
      api,
      workspace,
      available,
      imperator: imperatorReady
        ? {
            label: `${emperor.name} · Imperator (${legatus!.agentId})`,
            ask: async (task, context) => {
              const finished = await delegateThroughBridge(DELEGATOR_ID, task, { api, layout, workspace, emperor, bots: loadBridgeBots(), rootContext: context })
              const ok = finished.state === 'succeeded'

              return { ok, text: ok ? finished.result ?? '(no answer)' : finished.error ?? 'the delegation failed.' }
            }
          }
        : null,
      onAgentPost: (where, post) => {
        recordEveryoneMessage()
        notifyPost(where, post, visibleRef.current)
      }
    }
    recordEveryoneMessage()
    $everyoneChatDraft.set('')
    void postToTopic(deps, topic.id, text, selected)
  }

  const status = roster.error
    ? roster.error
    : replying
      ? `${replying} is replying…`
      : !roster.agents.length
        ? 'Finding agents…'
        : draft.trim() && wakes.length
          ? `Will wake: ${wakes.join(', ')}`
          : 'Pick who to wake, or @mention them (@everyone wakes all).'

  return (
    <section aria-label="Forum: message board" className="spqr-forum-board">
      <aside aria-label="Topics">
        <strong>Forum</strong>
        <ul>
          {board.topics.map(t => (
            <li key={t.id}>
              <button aria-current={t.id === topic?.id ? 'true' : undefined} onClick={() => setOpenId(t.id)} type="button">
                <span>{t.title}</span>
                {(t.id !== topic?.id || !visible) && topicUnread(board, t) && <i aria-label="unread" className="spqr-forum-dot" />}
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={event => {event.preventDefault(); startTopic()}}>
          <label className="sr-only" htmlFor="spqr-forum-new-topic">New topic title</label>
          <input id="spqr-forum-new-topic" onChange={event => setTitle(event.target.value)} placeholder="New topic…" value={title} />
          <button disabled={!title.trim()} type="submit">Start topic</button>
        </form>
      </aside>
      {topic && (
        <div className="spqr-forum-topic">
          <header>
            <h3>{topic.title}</h3>
            <span role="status">{status}</span>
            {replying && <button onClick={() => stopTopic(topic.id)} type="button">Stop</button>}
          </header>
          <div aria-label="Recipients" className="spqr-forum-recipients" role="group">
            <Tip label={imperatorReady ? 'The Imperator answers through the Workflow (its grapevines work first).' : legatusAgent ? agentProblem(legatusAgent) : 'Put an available agent in the Workflow Legatus position first.'}>
              <button
                aria-pressed={selected.includes(IMPERATOR)}
                disabled={!imperatorReady}
                onClick={() => toggle(IMPERATOR)}
                type="button"
              >Imperator{legatus ? ` · ${legatus.agentId}` : ''}</button>
            </Tip>
            {available.map(id => (
              <button aria-pressed={selected.includes(id)} key={id} onClick={() => toggle(id)} type="button">{id}</button>
            ))}
            {roster.agents.filter(agent => !agent.enabled && selected.includes(agent.id)).map(agent => (
              <button aria-pressed key={agent.id} onClick={() => toggle(agent.id)} type="button">{agentChoiceLabel(agent)}</button>
            ))}
          </div>
          {asleep.length > 0 && <p aria-label="Agents that will not answer" className="spqr-forum-notice" role="note">{asleep.map(agentProblem).join(' ')}</p>}
          {saveError && <p className="spqr-forum-notice" role="alert">{saveError}</p>}
          <div aria-label={`Posts in ${topic.title}`} className="spqr-forum-log" role="log">
            {!topic.posts.length && <p>No posts yet. @mention agents to wake them; they read the whole topic.</p>}
            {topic.posts.map(post => (
              <article data-kind={post.kind} data-state={post.state} key={post.id}>
                <b>{post.author}</b>
                <span>{post.text}</span>
              </article>
            ))}
            <div ref={logEnd} />
          </div>
          <form onSubmit={event => {event.preventDefault(); send()}}>
            <label className="sr-only" htmlFor="spqr-forum-reply">{`Reply to ${topic.title}`}</label>
            <textarea
              id="spqr-forum-reply"
              onChange={event => $everyoneChatDraft.set(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  send()
                }
              }}
              placeholder="Post to the topic… (@codex @puq, @everyone)"
              rows={2}
              value={draft}
            />
            <button disabled={!draft.trim() || !wakes.length || !workspace || !api} type="submit">Send</button>
          </form>
        </div>
      )}
    </section>
  )
}
