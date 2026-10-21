/**
 * Everything the UI can *do*. Each action is a thin wrapper over one or two
 * gateway methods so features stay easy to find and extend.
 */
import type { CompletionItem, ModelProvider, SessionOpenResult, SessionRow } from '@/lib/types'

import { rpc } from './client'
import { type ChatState, get, patchChat, set, timelineFromTranscript, toast, uid, type View } from './store'

const PROMPT_TIMEOUT_MS = 1_800_000 // prompt.submit acks can lag a long turn

function adopt(res: SessionOpenResult, title?: string): ChatState {
  const chat: ChatState = {
    id: res.session_id,
    storedId: res.stored_session_id ?? null,
    title: title ?? res.info?.title,
    info: res.info ?? {},
    items: timelineFromTranscript(res.messages ?? []),
    running: Boolean(res.running ?? res.info?.running),
    todos: [],
    pendingAttachments: []
  }

  set(s => ({ chats: { ...s.chats, [chat.id]: chat }, activeId: chat.id, view: 'chat' }))

  return chat
}

function fail(what: string) {
  return (err: unknown) => {
    toast(`${what}: ${err instanceof Error ? err.message : String(err)}`, 'error')
  }
}

// ── navigation ──

export const go = (view: View) => set({ view })
export const togglePalette = (open?: boolean) => set(s => ({ paletteOpen: open ?? !s.paletteOpen }))

// ── sessions ──

export async function refreshSessions() {
  try {
    const res = await rpc<{ sessions: SessionRow[] }>('session.list', { limit: 200 })
    set({ sessions: res.sessions ?? [] })
  } catch (err) {
    fail('Loading sessions')(err)
  }
}

export async function newSession(opts: { cwd?: string; model?: string; provider?: string } = {}) {
  try {
    const res = await rpc<SessionOpenResult>('session.create', { source: 'desktop', ...opts }, 120_000)

    return adopt(res)
  } catch (err) {
    fail('New session')(err)
  }
}

export async function openSession(row: SessionRow) {
  const existing = Object.values(get().chats).find(c => c.storedId === row.id || c.id === row.id)

  if (existing) {
    set({ activeId: existing.id, view: 'chat' })

    return
  }

  try {
    const res = await rpc<SessionOpenResult>('session.resume', { session_id: row.id, source: 'desktop' }, 120_000)
    adopt({ ...res, stored_session_id: res.stored_session_id ?? row.id }, row.title)
  } catch (err) {
    fail('Opening session')(err)
  }
}

export async function renameSession(storedId: string, title: string) {
  try {
    await rpc('session.title', { session_id: storedId, title })
    await refreshSessions()
  } catch (err) {
    fail('Rename')(err)
  }
}

export async function deleteSession(storedId: string) {
  try {
    await rpc('session.delete', { session_id: storedId })
    set(s => {
      const chats = { ...s.chats }
      const hit = Object.values(chats).find(c => c.storedId === storedId || c.id === storedId)

      if (hit) {
        delete chats[hit.id]
      }

      return { chats, activeId: hit && s.activeId === hit.id ? null : s.activeId }
    })
    await refreshSessions()
  } catch (err) {
    fail('Delete')(err)
  }
}

export async function branchSession(chatId: string) {
  try {
    const res = await rpc<SessionOpenResult>('session.branch', { session_id: chatId }, 60_000)

    if (res?.session_id) {
      adopt(res)
    }

    await refreshSessions()
  } catch (err) {
    fail('Branch')(err)
  }
}

// ── turns ──

export async function send(chatId: string, text: string): Promise<void> {
  const chat = get().chats[chatId]
  const trimmed = text.trim()

  if (!chat || !trimmed) {
    return
  }

  if (trimmed.startsWith('/')) {
    return runSlash(chatId, trimmed)
  }

  const attachments = chat.pendingAttachments

  patchChat(chatId, c => ({
    running: true,
    pendingAttachments: [],
    items: [...c.items, { kind: 'user', id: uid(), text: trimmed, attachments }]
  }))

  try {
    for (const path of attachments) {
      await rpc('image.attach', { session_id: chatId, path })
    }

    await rpc('prompt.submit', { session_id: chatId, text: trimmed, surface: 'desktop' }, PROMPT_TIMEOUT_MS)
  } catch (err) {
    patchChat(chatId, () => ({ running: false }))
    fail('Send')(err)
  }
}

export async function runSlash(chatId: string, command: string): Promise<void> {
  try {
    const res = await rpc<{ type?: string; output?: string; message?: string; notice?: string; warning?: string }>('slash.exec', {
      session_id: chatId,
      command
    }, 120_000)

    // `send`/`skill` dispatches hand back a message to submit as a normal turn.
    if ((res.type === 'send' || res.type === 'skill') && res.message) {
      return send(chatId, res.message)
    }

    const out = [res.output, res.notice, res.warning, res.message].filter(Boolean).join('\n')

    patchChat(chatId, c => ({
      items: [...c.items, { kind: 'user', id: uid(), text: command }, ...(out ? [{ kind: 'system' as const, id: uid(), text: out, level: 'info' as const }] : [])]
    }))
  } catch (err) {
    fail(command)(err)
  }
}

export async function interrupt(chatId: string) {
  try {
    await rpc('session.interrupt', { session_id: chatId })
  } catch (err) {
    fail('Stop')(err)
  }
}

export async function undo(chatId: string, intent: 'undo' | 'retry') {
  try {
    await rpc('session.undo', { session_id: chatId, intent })
    const res = await rpc<SessionOpenResult>('session.resume', { session_id: get().chats[chatId]?.storedId ?? chatId })
    patchChat(chatId, () => ({ items: timelineFromTranscript(res.messages ?? []) }))
  } catch (err) {
    fail(intent === 'retry' ? 'Retry' : 'Undo')(err)
  }
}

export async function attachImages(chatId: string, paths: string[]) {
  patchChat(chatId, c => ({ pendingAttachments: [...c.pendingAttachments, ...paths] }))
}

export function removeAttachment(chatId: string, path: string) {
  patchChat(chatId, c => ({ pendingAttachments: c.pendingAttachments.filter(p => p !== path) }))
}

/**
 * Slash completions. Items carry only the replacement *tail*: the accepted
 * text is `input.slice(0, replace_from) + item.text` (replace_from defaults to 1,
 * i.e. just after the leading "/").
 */
export async function completeSlash(chatId: string | null, text: string): Promise<{ items: CompletionItem[]; replaceFrom: number }> {
  try {
    const res = await rpc<{ items?: CompletionItem[]; replace_from?: number | null }>('complete.slash', { text, session_id: chatId })

    return { items: res.items ?? [], replaceFrom: res.replace_from ?? 1 }
  } catch {
    return { items: [], replaceFrom: 1 }
  }
}

// ── models & session settings ──

export async function modelOptions(chatId?: string | null): Promise<ModelProvider[]> {
  const res = await rpc<{ providers?: ModelProvider[] }>('model.options', chatId ? { session_id: chatId } : {})

  return res.providers ?? []
}

export async function setModel(chatId: string, model: string, provider?: string) {
  try {
    const value = provider ? `${model} --provider ${provider}` : model
    const res = await rpc<{ value?: string; confirm_required?: boolean; confirm_message?: string; warning?: string }>('config.set', {
      session_id: chatId,
      key: 'model',
      value
    }, 120_000)

    if (res.confirm_required && confirm(res.confirm_message || 'This model is expensive. Continue?')) {
      await rpc('config.set', { session_id: chatId, key: 'model', value, confirm_expensive_model: true }, 120_000)
    }

    if (res.warning) {
      toast(res.warning, 'warn')
    }

    patchChat(chatId, c => ({ info: { ...c.info, model, provider: provider ?? c.info.provider } }))
  } catch (err) {
    fail('Model switch')(err)
  }
}

/** Generic setter for config.set keys (yolo, fast, reasoning, personality, cwd, skin, …). */
export async function setConfig(key: string, value: unknown, chatId?: string | null) {
  try {
    return await rpc('config.set', { key, value, ...(chatId ? { session_id: chatId } : {}) }, 60_000)
  } catch (err) {
    fail(`Setting ${key}`)(err)
  }
}

// ── profiles ──

export function selectProfile(profile: string | null) {
  // Live sessions belong to the previous profile; start clean.
  set({ profile, chats: {}, activeId: null, prompts: [] })
  void refreshSessions()
}
