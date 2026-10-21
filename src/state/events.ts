/**
 * Gateway events → store. Every backend notification arrives here.
 * Event catalogue (with payload types): agent repo
 * apps/shared/src/gateway-contract.generated.ts → BackendGatewayEventMap.
 */
import type { GatewayEvent, ServerRequest } from '@/lib/gateway'
import type { ClarifyQuestion } from '@/lib/types'

import { refreshSessions } from './actions'
import { gateway } from './client'
import { type ChatState, chatIdFor, patchChat, type PendingPrompt, set, type TimelineItem, toast, uid } from './store'

/** Current open assistant segment, or a fresh one appended to the timeline. */
function withAssistant(c: ChatState, fn: (a: Extract<TimelineItem, { kind: 'assistant' }>) => void): Partial<ChatState> {
  const items = c.items.slice()
  let last = items[items.length - 1]

  if (!last || last.kind !== 'assistant' || !last.streaming) {
    last = { kind: 'assistant', id: uid(), text: '', reasoning: '', streaming: true }
    items.push(last)
  } else {
    last = { ...last }
    items[items.length - 1] = last
  }

  fn(last)

  return { items }
}

function closeAssistant(items: TimelineItem[]): TimelineItem[] {
  const last = items[items.length - 1]

  if (last?.kind === 'assistant' && last.streaming) {
    // Drop empty segments (a boundary before any text arrived).
    return last.text || last.reasoning ? [...items.slice(0, -1), { ...last, streaming: false }] : items.slice(0, -1)
  }

  return items
}

function updateTool(c: ChatState, toolId: string, patch: Partial<Extract<TimelineItem, { kind: 'tool' }>>): Partial<ChatState> {
  return { items: c.items.map(it => (it.kind === 'tool' && it.toolId === toolId ? { ...it, ...patch } : it)) }
}

export function handleEvent(ev: GatewayEvent) {
  const p = (ev.payload ?? {}) as any
  const id = chatIdFor(ev.session_id)

  switch (ev.type) {
    case 'gateway.ready':
      set({ skin: p.skin })

      return

    case 'sessions.changed':
      void refreshSessions()

      return

    case 'notification.show':
      toast(p.text, p.level, p.detail)

      return

    case 'preview.open':
      set(s => {
        const i = s.previews.findIndex(t => t.url === p.url)

        return i >= 0 ? { activePreview: i } : { previews: [...s.previews, { url: p.url, label: p.label }], activePreview: s.previews.length }
      })

      return

    case 'preview.close':
      set(s => ({ previews: p.url ? s.previews.filter(t => t.url !== p.url) : [], activePreview: 0 }))

      return

    case 'session.title': {
      const cid = chatIdFor(p.session_id) ?? id

      if (cid) {
        patchChat(cid, () => ({ title: p.title }))
      }

      set(s => ({ sessions: s.sessions.map(r => (r.id === p.session_id ? { ...r, title: p.title } : r)) }))

      return
    }

    // Canonical gateways deliver prompts as events instead of server requests.
    case 'approval.request':
    case 'clarify.request':
      enqueueCanonicalPrompt(ev)

      return

    case 'approval.settled':
    case 'clarify.settled':
    case 'request.cancel':
      set(s => ({ prompts: s.prompts.filter(x => x.id !== (p.prompt_id ?? p.request_id ?? p.id)) }))

      return
  }

  if (!id) {
    return
  }

  switch (ev.type) {
    case 'session.info':
      patchChat(id, c => ({ info: { ...c.info, ...p }, title: p.title || c.title }))
      break

    case 'message.start':
      patchChat(id, c => ({ running: true, status: undefined, ...withAssistant(c, () => undefined) }))
      break

    case 'message.delta':
      patchChat(id, c =>
        p.text == null ? { items: closeAssistant(c.items) } : withAssistant(c, a => void (a.text += p.text))
      )
      break

    case 'reasoning.delta':
    case 'thinking.delta':
    case 'reasoning.available':
      patchChat(id, c => withAssistant(c, a => void (a.reasoning += p.text ?? '')))
      break

    case 'message.interim':
      if (!p.already_streamed && p.text) {
        patchChat(id, c => ({ items: [...closeAssistant(c.items), { kind: 'assistant', id: uid(), text: p.text, reasoning: '', streaming: false }] }))
      }

      break

    case 'tool.start':
      patchChat(id, c => ({
        items: [
          ...closeAssistant(c.items),
          { kind: 'tool', id: uid(), toolId: p.tool_id, name: p.name, context: p.context ?? p.preview, args: p.args, status: 'running' }
        ]
      }))
      break

    case 'tool.progress':
      patchChat(id, c => updateTool(c, p.tool_id, { progress: p.message ?? (p.percent != null ? `${Math.round(p.percent)}%` : null) }))
      break

    case 'tool.complete':
      patchChat(id, c =>
        updateTool(c, p.tool_id, {
          status: 'done',
          summary: p.summary,
          resultText: p.result_text ?? (typeof p.result === 'string' ? p.result : null),
          diff: p.inline_diff,
          durationS: p.duration_s,
          progress: null
        })
      )
      break

    case 'todo.updated':
      patchChat(id, () => ({ todos: p.todos ?? [] }))
      break

    case 'status.update':
      patchChat(id, () => ({ status: p.text }))
      break

    case 'session.usage':
      patchChat(id, c => ({ usage: { ...c.usage, ...p } }))
      break

    case 'message.complete':
      patchChat(id, c => {
        let items = c.items
        const last = items[items.length - 1]

        // Non-streaming providers only send the final text.
        if (typeof p.text === 'string' && p.text && !(last?.kind === 'assistant' && last.text)) {
          items = withAssistant({ ...c, items }, a => void (a.text = p.text)).items!
        }

        items = closeAssistant(items)

        if (p.status === 'error' || p.error) {
          items = [...items, { kind: 'system', id: uid(), text: p.error || p.failure_reason || 'The turn failed.', level: 'error' }]
        } else if (p.status === 'interrupted') {
          items = [...items, { kind: 'system', id: uid(), text: 'Interrupted.', level: 'info' }]
        }

        if (p.warning) {
          items = [...items, { kind: 'system', id: uid(), text: p.warning, level: 'warn' }]
        }

        return { items, running: false, status: undefined, usage: p.usage ?? c.usage }
      })
      break

    case 'error':
      patchChat(id, c => ({ running: false, items: [...closeAssistant(c.items), { kind: 'system', id: uid(), text: p.message, level: 'error' }] }))
      break

    case 'notice':
    case 'agent.print':
      if (p.message || p.text) {
        patchChat(id, c => ({ items: [...c.items, { kind: 'system', id: uid(), text: p.message ?? p.text, level: 'info' }] }))
      }

      break

    case 'background.complete':
    case 'btw.complete':
      patchChat(id, c => ({ items: [...c.items, { kind: 'system', id: uid(), text: `[${ev.type.split('.')[0]}] ${p.text ?? p.result ?? 'done'}`, level: 'info' }] }))
      break
  }
}

// ── server → client requests (legacy `hermes serve` path) ──

export function handleServerRequest(req: ServerRequest): boolean {
  const p = req.params ?? {}
  const done = () => set(s => ({ prompts: s.prompts.filter(x => x.id !== String(req.id)) }))

  switch (req.method) {
    case 'approval':
      push({
        id: String(req.id),
        kind: 'approval',
        sessionId: chatIdFor(p.session_id),
        command: p.command,
        description: p.description,
        choices: p.choices ?? ['once', 'session', 'always', 'deny'],
        respond: r => (req.respond(r), done())
      })

      return true

    case 'clarify':
      push({
        id: String(req.id),
        kind: 'clarify',
        sessionId: chatIdFor(p.session_id),
        questions: (p.questions ?? []) as ClarifyQuestion[],
        respond: r => (req.respond(r), done())
      })

      return true

    case 'sudo':
    case 'secret':
      push({
        id: String(req.id),
        kind: req.method,
        sessionId: chatIdFor(p.session_id),
        label: req.method === 'sudo' ? `sudo password for: ${p.command ?? ''}` : (p.prompt ?? p.env_var),
        respond: r => (req.respond(r), done())
      })

      return true
  }

  // Unhandled: tour, theme.pick, vault.*, preview.act, terminal.read, setup_beat …
  return false
}

function push(prompt: PendingPrompt) {
  set(s => ({ prompts: [...s.prompts.filter(x => x.id !== prompt.id), prompt] }))
}

function enqueueCanonicalPrompt(ev: GatewayEvent) {
  const p = (ev.payload ?? {}) as any
  const sid = ev.session_id
  const id = String(p.prompt_id)
  const done = () => set(s => ({ prompts: s.prompts.filter(x => x.id !== id) }))
  const base = { session_id: sid, request_id: id, ...(ev.profile ? { profile: ev.profile } : {}) }

  if (ev.type === 'approval.request') {
    push({
      id,
      kind: 'approval',
      sessionId: chatIdFor(sid),
      command: p.command,
      description: p.description,
      choices: p.choices ?? ['once', 'session', 'always', 'deny'],
      respond: (r: { choice: string }) => (void gateway().request('approval.respond', { ...base, choice: r.choice }), done())
    })
  } else {
    push({
      id,
      kind: 'clarify',
      sessionId: chatIdFor(sid),
      questions: [{ qid: 'q', question: p.question ?? '', choices: p.choices, multi_select: p.multi_select }],
      respond: (r: { answers: Record<string, string | null> }) =>
        (void gateway().request('clarify.respond', { ...base, answer: r.answers.q ?? '' }), done())
    })
  }
}
