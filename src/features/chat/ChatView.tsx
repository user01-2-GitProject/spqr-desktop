import { branchSession, interrupt, newSession, undo } from '@/state/actions'
import { useApp } from '@/state/store'

import { Composer } from './Composer'
import { ModelPicker } from './ModelPicker'
import { PromptCard } from './PromptCard'
import { SessionSidebar } from './SessionSidebar'
import { Timeline } from './Timeline'

export function ChatView() {
  return (
    <div data-part="chat">
      <SessionSidebar />
      <ChatPane />
    </div>
  )
}

function ChatPane() {
  const chat = useApp(s => (s.activeId ? s.chats[s.activeId] : undefined))
  const prompts = useApp(s => s.prompts)

  // Prompts for this chat, plus any we couldn't attribute to a chat.
  const mine = prompts.filter(p => !p.sessionId || p.sessionId === chat?.id)

  if (!chat) {
    return (
      <section data-part="chat-empty">
        <p>No session open.</p>
        <button onClick={() => void newSession()}>New chat (Ctrl+N)</button>
        {mine.map(p => (
          <PromptCard key={p.id} prompt={p} />
        ))}
      </section>
    )
  }

  const { info, usage } = chat

  return (
    <section aria-label={chat.title || 'Chat'} data-part="chat-pane" data-running={chat.running || undefined}>
      <header data-part="chat-header">
        <h2>{chat.title || 'New chat'}</h2>
        <ModelPicker chat={chat} />
        <span data-part="chat-meta">
          {info.cwd && <span title="Working directory">{info.cwd}</span>}
          {info.branch && <span title="Git branch">⎇ {info.branch}</span>}
          {usage?.context_percent != null && <span title="Context used">ctx {Math.round(usage.context_percent)}%</span>}
          {usage?.total != null && <span title="Tokens">{usage.total} tok</span>}
        </span>
        <span data-part="chat-actions">
          <button disabled={chat.running} onClick={() => void undo(chat.id, 'retry')}>
            Retry
          </button>
          <button disabled={chat.running} onClick={() => void undo(chat.id, 'undo')}>
            Undo
          </button>
          <button disabled={chat.running} onClick={() => void branchSession(chat.id)}>
            Branch
          </button>
        </span>
      </header>

      <Timeline items={chat.items} />

      {chat.todos.length > 0 && (
        <details data-part="todos" open>
          <summary>Todos ({chat.todos.filter(t => t.status === 'completed').length}/{chat.todos.length})</summary>
          <ul>
            {chat.todos.map((t, i) => (
              <li data-status={t.status} key={t.id ?? i}>
                {t.content ?? JSON.stringify(t)}
              </li>
            ))}
          </ul>
        </details>
      )}

      {mine.map(p => (
        <PromptCard key={p.id} prompt={p} />
      ))}

      {chat.running && (
        <div data-part="run-status">
          <span>{chat.status || 'Working…'}</span>
          <button onClick={() => void interrupt(chat.id)}>Stop</button>
        </div>
      )}

      <Composer chat={chat} />
    </section>
  )
}
