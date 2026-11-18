import './everyone-chat.css'

import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'

import { loadBridgeBots } from '../bridge/bots'
import { EMPEROR_EVENT, loadEmperor } from '../bridge/emperors'
import { useSpqrRoster } from '../bridge/roster'
import { startSpqrTask } from '../bridge/tasks'
import type { BridgeApi } from '../bridge/types'
import { ACTION_ROOMS } from '../game/duty'
import { DELEGATOR_ID } from '../workflow/delegation'
import { bridgeErrorText, delegateThroughBridge, taskOutcome, waitForBridgeTask } from '../workflow/runtime'
import { $workflowLayout } from '../workflow/store'
import { $everyoneChatDraft } from './everyone-draft'
import { recordEveryoneMessage } from './everyone-metrics'
import {
  $forumTranscript,
  forumContext,
  forumMessageId,
  type ForumMessage,
  IMPERATOR,
  loadForumRecipients,
  MAX_FORUM_AGENTS,
  planForumMessage,
  saveForumRecipients,
  updateForumTranscript
} from './forum'

/** Agents talking in the Forum stand on the Podium (the senatorial terrace). */
const FORUM_ROOM = ACTION_ROOMS['convene-curia']

const patch = (id: string, change: Partial<ForumMessage>) =>
  updateForumTranscript(current => current.map(message => message.id === id ? { ...message, ...change } : message))

/** The Forum: Jimmy talks to the agents he picks, or to the Imperator. */
export function EveryoneChat({ api = window.spqrDesktop?.bridge }: { api?: BridgeApi } = {}) {
  const roster = useSpqrRoster(api)
  const layout = useStore($workflowLayout)
  const messages = useStore($forumTranscript)
  const draft = useStore($everyoneChatDraft)
  const [selected, setSelected] = useState<string[]>(loadForumRecipients)
  const [pending, setPending] = useState(0)
  const [notice, setNotice] = useState('')
  const [emperor, setEmperor] = useState(loadEmperor)

  useEffect(() => {
    const refresh = () => setEmperor(loadEmperor())
    window.addEventListener(EMPEROR_EVENT, refresh)
    return () => window.removeEventListener(EMPEROR_EVENT, refresh)
  }, [])

  const available = roster.agents.filter(agent => agent.enabled).map(agent => agent.id)
  const workspace = roster.status?.defaultWorkspace || (roster.status?.repo ? `${roster.status.repo}/workspaces` : '')
  const legatus = layout.positions[DELEGATOR_ID]?.occupant
  const imperatorReady = Boolean(legatus && available.includes(legatus.agentId))
  const plan = planForumMessage(draft, selected, available, imperatorReady)
  const recipientCount = plan.agents.length + (plan.imperator ? 1 : 0)

  const toggle = (id: string) => {
    const next = selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id]
    setSelected(next)
    saveForumRecipients(next)
  }

  const askAgent = async (agentId: string, text: string, history: ForumMessage[]) => {
    const reply: ForumMessage = { id: forumMessageId(), author: agentId, kind: 'agent', text: 'Thinking…', state: 'pending', at: Date.now() }
    updateForumTranscript(current => [...current, reply])

    try {
      const started = await startSpqrTask(api!, {
        agent_id: agentId,
        task: text,
        workspace,
        context: forumContext(agentId, history),
        access: 'read_only'
      }, FORUM_ROOM)
      const outcome = taskOutcome(await waitForBridgeTask(api!, started.job.slot, started.view.task_id))
      patch(reply.id, { text: outcome.ok ? outcome.text : `Could not answer: ${outcome.text}`, state: outcome.ok ? 'done' : 'failed' })

      // A failed turn is not a message the room received, so it must not
      // inflate the Colosseum gazette's count.
      if (outcome.ok) {recordEveryoneMessage()}
    } catch (error) {
      patch(reply.id, { text: `Could not answer: ${bridgeErrorText(error)}`, state: 'failed' })
    }
  }

  const askImperator = async (text: string, history: ForumMessage[]) => {
    const author = `${emperor.name} · Imperator (${legatus!.agentId})`
    const reply: ForumMessage = { id: forumMessageId(), author, kind: 'imperator', text: 'Delegating along the Workflow…', state: 'pending', at: Date.now() }
    updateForumTranscript(current => [...current, reply])

    try {
      const finished = await delegateThroughBridge(DELEGATOR_ID, text, {
        api: api!,
        layout,
        workspace,
        emperor,
        bots: loadBridgeBots(),
        rootContext: forumContext(`the Imperator (${legatus!.agentId})`, history)
      })
      const ok = finished.state === 'succeeded'
      patch(reply.id, { text: ok ? finished.result ?? '(no answer)' : `Could not answer: ${finished.error ?? 'the delegation failed.'}`, state: ok ? 'done' : 'failed' })

      if (ok) {recordEveryoneMessage()}
    } catch (error) {
      patch(reply.id, { text: `Could not answer: ${bridgeErrorText(error)}`, state: 'failed' })
    }
  }

  const send = async () => {
    const text = draft.trim()

    if (!api || !text || !workspace || !recipientCount) {return}
    const history = $forumTranscript.get()
    const mine: ForumMessage = { id: forumMessageId(), author: 'Jimmy', kind: 'you', text, state: 'sent', at: Date.now() }
    updateForumTranscript(current => [...current, mine])
    recordEveryoneMessage()
    $everyoneChatDraft.set('')
    setNotice(plan.dropped.length
      ? `Only ${MAX_FORUM_AGENTS} agents per message; not sent to ${plan.dropped.join(', ')}.`
      : '')
    setPending(count => count + recipientCount)

    const asks = [
      ...(plan.imperator ? [askImperator(text, history)] : []),
      ...plan.agents.map(agentId => askAgent(agentId, text, history))
    ].map(ask => ask.finally(() => setPending(count => count - 1)))

    await Promise.all(asks)
  }

  const status = roster.error
    ? roster.error
    : !roster.agents.length
      ? 'Finding agents…'
      : pending
        ? `Waiting for ${pending} ${pending === 1 ? 'reply' : 'replies'}…`
        : recipientCount
          ? `To ${[plan.imperator ? 'the Imperator' : '', ...plan.agents].filter(Boolean).join(', ')}`
          : 'Pick who to talk to, or @mention them.'

  return (
    <section aria-label="Forum: group chat" className="spqr-everyone-chat">
      <header>
        <strong>Forum</strong>
        <span role="status">{status}</span>
      </header>
      <div aria-label="Recipients" className="spqr-forum-recipients" role="group">
        <button
          aria-pressed={selected.includes(IMPERATOR)}
          disabled={!imperatorReady}
          onClick={() => toggle(IMPERATOR)}
          title={imperatorReady ? 'The Imperator answers through the Workflow (its grapevines work first).' : 'Put an available agent in the Workflow Legatus position first.'}
          type="button"
        >Imperator{legatus ? ` · ${legatus.agentId}` : ''}</button>
        {available.map(id => (
          <button aria-pressed={selected.includes(id)} key={id} onClick={() => toggle(id)} type="button">{id}</button>
        ))}
        {messages.length > 0 && (
          <button className="spqr-forum-clear" disabled={pending > 0} onClick={() => updateForumTranscript(() => [])} type="button">Clear</button>
        )}
      </div>
      <div aria-live="polite" className="spqr-everyone-log">
        {!messages.length && <p>Talk to the Imperator or to the agents you pick. @mention an agent to ask just them.</p>}
        {messages.map(message => (
          <article data-kind={message.kind} data-state={message.state} key={message.id}>
            <b>{message.author}</b>
            <span>{message.text}</span>
          </article>
        ))}
      </div>
      {notice && <p className="spqr-forum-notice" role="alert">{notice}</p>}
      <form onSubmit={event => {event.preventDefault(); void send()}}>
        <label className="sr-only" htmlFor="spqr-everyone-input">Message the Forum</label>
        <textarea
          id="spqr-everyone-input"
          onChange={event => $everyoneChatDraft.set(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              void send()
            }
          }}
          placeholder="Message the Forum…"
          rows={2}
          value={draft}
        />
        <button disabled={!draft.trim() || !recipientCount || !workspace || !api} type="submit">Send</button>
      </form>
    </section>
  )
}
