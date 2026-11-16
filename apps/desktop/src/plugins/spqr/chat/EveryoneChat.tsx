import './everyone-chat.css'

import { useStore } from '@nanostores/react'
import { useState } from 'react'

import { useSpqrRoster } from '../bridge/roster'
import type { BridgeApi, BridgeTask } from '../bridge/types'
import { recordEveryoneMessage } from './everyone-metrics'
import { $everyoneChatDraft } from './everyone-draft'

interface Message { author: string; text: string }

const taskError = (error: unknown) => error instanceof Error ? error.message : String(error)

async function finish(api: BridgeApi, slot: string, task: BridgeTask): Promise<BridgeTask> {
  let current = task

  while (!current.terminal) {current = await api.get({ slot, task_id: current.task_id, wait_seconds: 1 })}

  return current
}

/** The SPQR room: every enabled bridge agent receives each user turn. */
export function EveryoneChat({ api = window.spqrDesktop?.bridge }: { api?: BridgeApi } = {}) {
  const roster = useSpqrRoster(api)
  const participants = roster.agents.filter(agent => agent.enabled)
  const workspace = roster.status?.defaultWorkspace ?? roster.status?.repo ?? ''
  const [messages, setMessages] = useState<Message[]>([])
  const draft = useStore($everyoneChatDraft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const send = async () => {
    const text = draft.trim()

    if (!api || !text || !workspace || !participants.length || busy) {return}
    const userMessage = { author: 'You', text }
    recordEveryoneMessage()
    const history = [...messages, userMessage]
    setMessages(history)
    $everyoneChatDraft.set('')
    setBusy(true)
    setError('')

    let roomHistory = history

    for (const participant of participants) {
      const context = [
        'You are participating in the SPQR everyone room. Reply to the user as yourself.',
        ...roomHistory.map(message => `${message.author}: ${message.text}`)
      ].join('\n\n')
      let reply: Message
      let failed = false

      try {
        const task = await api.start({
          slot: participant.slot,
          agent_id: participant.id,
          task: text,
          workspace,
          context,
          access: 'read_only'
        })
        const done = await finish(api, participant.slot, task)

        reply = { author: `${participant.slot} · ${participant.id}`, text: done.result_text?.trim() || done.error || 'No response.' }
      } catch (reason) {
        failed = true
        reply = { author: `${participant.slot} · ${participant.id}`, text: `Could not answer: ${taskError(reason)}` }
      }

      roomHistory = [...roomHistory, reply]
      // A failed turn is not a message the room received, so it must not inflate
      // the Forum's gazette count.
      if (!failed) {recordEveryoneMessage()}
      setMessages(roomHistory)
    }
    setBusy(false)
  }

  return (
    <section aria-label="Forum: everyone group chat" className="spqr-everyone-chat">
      <header>
        <strong>Forum</strong>
        <span>{participants.length ? `${participants.length} participants` : error || roster.error || 'Finding participants…'}</span>
      </header>
      <div aria-live="polite" className="spqr-everyone-log">
        {!messages.length && <p>Everyone enabled in SPQR Bridge will answer here.</p>}
        {messages.map((message, index) => <article key={`${message.author}:${index}`}><b>{message.author}</b><span>{message.text}</span></article>)}
      </div>
      <form onSubmit={event => {event.preventDefault(); void send()}}>
        <label className="sr-only" htmlFor="spqr-everyone-input">Message everyone</label>
        <textarea id="spqr-everyone-input" onChange={event => $everyoneChatDraft.set(event.target.value)} placeholder="Message everyone…" rows={2} value={draft} />
        <button disabled={!draft.trim() || !participants.length || busy} type="submit">{busy ? 'Waiting…' : 'Send'}</button>
      </form>
    </section>
  )
}
