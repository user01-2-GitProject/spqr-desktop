import { atom } from 'nanostores'

/** One line in the SPQR chat dock. Agent output is plain text, never markup. */
export interface DockMessage {
  agentId?: string
  at: number
  author: string
  id: string
  slot?: string
  state?: string
  taskId?: string
  terminal?: boolean
  text: string
}

export type DockChats = { group: DockMessage[]; individual: Record<string, DockMessage[]> }

/** The group chat is the room; every member's own chat is keyed by identity. */
export const GROUP_CHAT = ''
const STORAGE_KEY = 'spqr-chats:dock:v1'
const LIMIT = 60

export function chatKey(member: { agentId: string; slot: string }): string {
  return `${member.slot}\0${member.agentId}`
}

const text = (value: unknown) => typeof value === 'string' && value ? value : undefined

function clean(value: unknown): DockMessage | null {
  if (!value || typeof value !== 'object') {return null}
  const message = value as Partial<DockMessage>

  if (typeof message.id !== 'string' || typeof message.author !== 'string' || typeof message.at !== 'number' || typeof message.text !== 'string') {return null}

  return {
    id: message.id,
    author: message.author,
    at: message.at,
    text: message.text,
    agentId: text(message.agentId),
    slot: text(message.slot),
    state: text(message.state),
    taskId: text(message.taskId),
    terminal: typeof message.terminal === 'boolean' ? message.terminal : undefined
  }
}

const cleanList = (value: unknown): DockMessage[] => Array.isArray(value)
  ? value.map(clean).filter((message): message is DockMessage => Boolean(message)).slice(-LIMIT)
  : []

export function loadDockChats(): DockChats {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')

    if (!raw || typeof raw !== 'object') {return { group: [], individual: {} }}
    const saved = raw as { group?: unknown; individual?: unknown }

    const individual = Object.fromEntries(
      Object.entries((saved.individual ?? {}) as Record<string, unknown>).map(([key, list]) => [key, cleanList(list)])
    )

    return { group: cleanList(saved.group), individual }
  } catch {
    return { group: [], individual: {} }
  }
}

export const $dockChats = atom<DockChats>(loadDockChats())

$dockChats.listen(chats => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(chats))
  } catch {
    // The dock keeps working for this session if storage is unavailable.
  }
})

export function messagesFor(chats: DockChats, chat: string): DockMessage[] {
  return chat === GROUP_CHAT ? chats.group : chats.individual[chat] ?? []
}

export function postMessage(chat: string, message: DockMessage) {
  const current = $dockChats.get()

  if (chat === GROUP_CHAT) {
    $dockChats.set({ ...current, group: [...current.group, message].slice(-LIMIT) })

    return
  }

  $dockChats.set({
    ...current,
    individual: { ...current.individual, [chat]: [...(current.individual[chat] ?? []), message].slice(-LIMIT) }
  })
}

/** Patch every copy of a task (the room and the member's own chat see one run). */
export function patchTask(taskId: string, patch: Partial<DockMessage>) {
  const current = $dockChats.get()
  const apply = (list: DockMessage[]) => list.map(message => message.taskId === taskId ? { ...message, ...patch } : message)
  const individual = Object.fromEntries(Object.entries(current.individual).map(([key, list]) => [key, apply(list)]))

  $dockChats.set({ group: apply(current.group), individual })
}

/** One entry per running task, whichever chats it is mirrored in. */
export function runningTasks(chats: DockChats): { chat: string; message: DockMessage }[] {
  const seen = new Set<string>()
  const entries: [string, DockMessage[]][] = [[GROUP_CHAT, chats.group], ...Object.entries(chats.individual)]

  return entries.flatMap(([chat, list]) => list.flatMap(message => {
    if (!message.taskId || message.terminal || seen.has(message.taskId)) {return []}
    seen.add(message.taskId)

    return [{ chat, message }]
  }))
}
