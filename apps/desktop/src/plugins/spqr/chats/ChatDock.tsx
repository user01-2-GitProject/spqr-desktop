import './chats.css'

import { Button, Tip } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { loadEmperor } from '../bridge/emperors'
import type { BridgeApi, BridgeStatus } from '../bridge/types'
import { useWorkflowDiscovery } from '../workflow/discovery'

import {
  $dockChats,
  chatKey,
  type DockMessage,
  GROUP_CHAT,
  messagesFor,
  patchTask,
  postMessage,
  runningTasks
} from './store'

const POLL_MS = 4000

function reason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)

  // Electron prefixes IPC rejections with the channel; the bridge's reason is what matters.
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

const label = (member: { agentId: string; slot: string }) => `${member.slot} · ${member.agentId}`

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

/**
 * The left column under sessions: one group chat, a column per member, and a
 * single composer. A message starts a read-only Bridge task for every recipient
 * (the room) or for the member whose chat is focused; the run streams back into
 * the chat that owns it, in the emperor's voice.
 */
export function ChatDock({ api = window.hermesDesktop?.spqrBridge }: { api?: BridgeApi } = {}) {
  const chats = useStore($dockChats)
  const discovery = useWorkflowDiscovery(api)
  const members = useMemo(() => (discovery.data?.occupants ?? []).filter(member => member.enabled), [discovery.data])
  const [target, setTarget] = useState(GROUP_CHAT)
  const [draft, setDraft] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [status, setStatus] = useState<BridgeStatus | null>(null)
  const [error, setError] = useState('')
  const log = useRef<HTMLOListElement>(null)

  const active = target && members.some(member => chatKey(member) === target) ? target : GROUP_CHAT
  const activeLabel = active ? label(members.find(member => chatKey(member) === active)!) : 'Group chat'
  const messages = messagesFor(chats, active)
  const running = runningTasks(chats)
  const ready = Boolean(status?.daemonRunning && status.scriptFound)

  useEffect(() => {
    if (!api) {return}

    let live = true

    void api.status().then(next => {
      if (!live) {return}
      setStatus(next)
      setWorkspace(current => current || next.defaultWorkspace || `${next.repo}/workspaces`)
    }).catch(cause => live && setError(reason(cause)))

    return () => {
      live = false
    }
  }, [api])

  useEffect(() => {
    const node = log.current

    if (node) {node.scrollTop = node.scrollHeight}
  }, [messages])

  // One pass at a time: refresh every live run, then fold a finished one into its chat.
  useEffect(() => {
    if (!api) {return}

    let busy = false

    const timer = window.setInterval(() => {
      const pending = runningTasks($dockChats.get())

      if (busy || !pending.length) {return}
      busy = true

      void Promise.all(pending.map(async ({ chat, message }) => {
        if (!message.slot || !message.taskId) {return}
        const memberChat = chatKey({ slot: message.slot, agentId: message.agentId ?? '' })

        try {
          const view = await api.get({ slot: message.slot, task_id: message.taskId })

          patchTask(message.taskId, { state: view.state, terminal: view.terminal })

          if (!view.terminal) {return}

          const result: DockMessage = {
            id: `${message.taskId}-result-${chat}`,
            author: label({ agentId: view.agent_id, slot: message.slot }),
            at: Date.now(),
            text: view.error?.trim() || view.stderr_tail?.trim() || view.result_text?.trim() || `Task ${view.state}.`,
            state: view.state,
            terminal: true
          }

          postMessage(chat, result)

          if (chat !== memberChat && message.agentId) {postMessage(memberChat, { ...result, id: `${result.id}-own` })}
        } catch {
          // A missed poll leaves the run marked working; the next pass retries.
        }
      })).finally(() => {
        busy = false
      })
    }, POLL_MS)

    return () => window.clearInterval(timer)
  }, [api])

  const cycleTarget = () => {
    const keys = [GROUP_CHAT, ...members.map(chatKey)]
    const at = keys.indexOf(active)

    setTarget(keys[(at + 1) % keys.length] ?? GROUP_CHAT)
  }

  const send = async () => {
    const text = draft.trim()

    if (!api || !text) {return}

    const recipients = active ? members.filter(member => chatKey(member) === active) : members

    if (!recipients.length) {
      setError('No enabled agent can take this message.')

      return
    }

    if (!ready || !workspace.trim()) {
      setError('The Bridge is off or has not reported a workspace. Check the Workflow column.')

      return
    }

    setError('')
    setDraft('')
    postMessage(active, { id: newId(), author: 'You', at: Date.now(), text })

    await Promise.all(recipients.map(async member => {
      const own = chatKey(member)

      const mirror = (message: DockMessage) => {
        postMessage(own, message)

        if (active === GROUP_CHAT) {postMessage(GROUP_CHAT, { ...message, id: `${message.id}-room` })}
      }

      try {
        const started = await api.start({
          slot: member.slot,
          agent_id: member.agentId,
          task: text,
          workspace: workspace.trim(),
          context: loadEmperor().voice,
          access: 'read_only'
        })

        mirror({
          id: `${started.task_id}:${own}`,
          author: label(member),
          at: Date.now(),
          text: 'Working…',
          agentId: member.agentId,
          slot: member.slot,
          state: started.state,
          taskId: started.task_id,
          terminal: started.terminal
        })
      } catch (cause) {
        mirror({
          id: newId(),
          author: label(member),
          at: Date.now(),
          text: reason(cause),
          agentId: member.agentId,
          slot: member.slot,
          state: 'failed',
          terminal: true
        })
      }
    }))
  }

  const stop = async () => {
    if (!api) {return}

    await Promise.all(running.map(async ({ message }) => {
      if (!message.slot || !message.taskId) {return}

      try {
        const view = await api.cancel({ slot: message.slot, task_id: message.taskId })

        patchTask(message.taskId, { state: view.state, terminal: view.terminal })
      } catch (cause) {
        setError(reason(cause))
      }
    }))
  }

  const initial = (member: { agentId: string }) => member.agentId.slice(0, 2).toUpperCase()

  return (
    <section aria-label="Group chat" className="spqr-chat-dock" data-slot="spqr_chat_dock">
      <header className="spqr-chat-dock-head">
        <div>
          <span>Common room</span>
          <strong>{activeLabel}</strong>
        </div>
        {running.length > 0
          ? <button className="spqr-chat-stop" onClick={() => void stop()} type="button">{running.length > 1 ? `Stop ${running.length}` : 'Stop'}</button>
          : <span className="spqr-chat-count">{members.length} members</span>}
      </header>

      <ol aria-live="polite" className="spqr-chat-log" ref={log}>
        {!messages.length && (
          <li className="spqr-chat-empty">
            {members.length ? 'Nothing said yet. One message reaches every member of the room.' : 'No enabled agents in the Bridge yet.'}
          </li>
        )}
        {messages.map(message => (
          <li data-state={message.state} key={message.id}>
            <span className="spqr-chat-author">{message.author}</span>
            <span className="spqr-chat-text">{message.text}</span>
            {message.state && <span className="spqr-chat-state">{message.state}</span>}
          </li>
        ))}
      </ol>

      <nav aria-label="Individual chats" className="spqr-chat-tiles">
        {!members.length && <p className="spqr-chat-empty">Individual chats appear once an agent is enabled.</p>}
        {members.map(member => {
          const key = chatKey(member)
          const own = messagesFor(chats, key).slice(-2)

          return (
            <button
              aria-label={`${label(member)} chat`}
              aria-pressed={active === key}
              className="spqr-chat-tile"
              key={key}
              onClick={() => setTarget(active === key ? GROUP_CHAT : key)}
              type="button"
            >
              <span className="spqr-chat-tile-head">
                <strong>{member.agentId}</strong>
                <small>{member.slot}</small>
              </span>
              <span className="spqr-chat-tile-log">
                {own.length ? own.map(line => <span className="spqr-chat-tile-line" key={line.id}>{line.text}</span>) : 'No messages'}
              </span>
            </button>
          )
        })}
      </nav>

      <div className="spqr-chat-composer">
        <Tip label="Change recipient">
          <button
            aria-label={`Send to ${activeLabel}`}
            className="spqr-chat-square"
            onClick={cycleTarget}
            type="button"
          >
            {active ? initial(members.find(member => chatKey(member) === active)!) : 'ALL'}
          </button>
        </Tip>
        <textarea
          aria-label="Message"
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              void send()
            }
          }}
          placeholder="One message for the whole room…"
          rows={2}
          value={draft}
        />
        <button aria-label="Send message" className="spqr-chat-square" disabled={!draft.trim()} onClick={() => void send()} type="button">▸</button>
      </div>

      <div className="spqr-chat-dock-foot">
        <span>{ready ? 'Read-only tasks · Enter sends' : api ? 'Bridge off' : 'Bridge unavailable'}</span>
        <Button onClick={() => setTarget(GROUP_CHAT)} size="sm" variant="ghost">Group</Button>
      </div>

      {error && <p className="spqr-chat-error" role="alert">{error}</p>}
      {discovery.error && <p className="spqr-chat-error" role="status">Could not read the Bridge; the room still works offline.</p>}
    </section>
  )
}
