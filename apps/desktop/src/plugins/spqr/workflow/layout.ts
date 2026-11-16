export const WORKFLOW_LAYOUT_KEY = 'spqr-workflow:layout:v2'
export const WORKFLOW_LAYOUT_EVENT = 'spqr-workflow:layout-change'
export const WORKFLOW_TASK_LAYOUTS_KEY = 'spqr-workflow:task-layouts:v2'
const LEGACY_LAYOUT_KEY = 'spqr-bridge:hierarchy:v1'

export interface WorkflowOccupant {
  agentId: string
  botId?: string
  slot: string
}

export interface WorkflowPosition {
  at?: { x: number; y: number }
  id: string
  label: string
  occupant: WorkflowOccupant | null
}

export interface WorkflowVine {
  fromPositionId: string
  id: string
  toPositionId: string
}

export interface WorkflowLayout {
  positionOrder: string[]
  positions: Record<string, WorkflowPosition>
  sourceSlotHint?: string
  version: 2
  vines: Record<string, WorkflowVine>
}

const positionId = (index: number) => index === 0 ? 'delegator' : `position-${index + 1}`
const positionLabel = (index: number) => index === 0 ? 'Delegator' : `Position ${index + 1}`
const occupantKey = (occupant: WorkflowOccupant) => `${occupant.slot}\0${occupant.agentId}\0${occupant.botId ?? ''}`

export const createWorkflowVineId = () => `vine-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

export function createWorkflowLayout(positionCount = 4): WorkflowLayout {
  const count = Math.max(1, Math.floor(positionCount))
  const positionOrder = Array.from({ length: count }, (_, index) => positionId(index))
  const positions = Object.fromEntries(positionOrder.map((id, index) => [id, { id, label: positionLabel(index), occupant: null }]))

  return { version: 2, positionOrder, positions, vines: {} }
}

function cleanText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function normalizeWorkflowLayout(value: unknown): WorkflowLayout | null {
  if (!value || typeof value !== 'object' || (value as { version?: unknown }).version !== 2) {return null}
  const raw = value as Partial<WorkflowLayout>

  if (!Array.isArray(raw.positionOrder) || !raw.positions || typeof raw.positions !== 'object') {return null}
  const positionOrder: string[] = []
  const positions: Record<string, WorkflowPosition> = {}

  for (const item of raw.positionOrder) {
    const id = cleanText(item)
    const candidate = id ? (raw.positions as Record<string, Partial<WorkflowPosition>>)[id] : undefined
    const label = cleanText(candidate?.label)

    if (!id || positions[id] || !candidate || candidate.id !== id || !label) {return null}
    const slot = cleanText(candidate.occupant?.slot)
    const agentId = cleanText(candidate.occupant?.agentId)

    if (Boolean(slot) !== Boolean(agentId)) {return null}
    positionOrder.push(id)
    const botId = cleanText(candidate.occupant?.botId)
    const at = candidate.at
    if (at !== undefined && (!at || typeof at !== 'object' || !Number.isFinite(at.x) || !Number.isFinite(at.y) || at.x < 0 || at.y < 0)) {return null}
    positions[id] = {
      id,
      label,
      occupant: slot && agentId ? { slot, agentId, ...(botId ? { botId } : {}) } : null,
      ...(at ? { at: { x: at.x!, y: at.y! } } : {})
    }
  }

  if (!positionOrder.length || Object.keys(raw.positions).length !== positionOrder.length) {return null}
  const seenOccupants = new Set<string>()

  for (const position of Object.values(positions)) {
    if (!position.occupant) {continue}
    const key = occupantKey(position.occupant)

    if (seenOccupants.has(key)) {return null}
    seenOccupants.add(key)
  }

  const vines: Record<string, WorkflowVine> = {}
  const vineTargets = new Set<string>()

  if (raw.vines && typeof raw.vines === 'object') {
    for (const [key, candidate] of Object.entries(raw.vines)) {
      const vine = candidate as Partial<WorkflowVine>
      const id = cleanText(vine.id)
      const fromPositionId = cleanText(vine.fromPositionId)
      const toPositionId = cleanText(vine.toPositionId)

      if (!id || key !== id || !fromPositionId || !toPositionId || fromPositionId === toPositionId || !positions[fromPositionId] || !positions[toPositionId] || vineTargets.has(toPositionId)) {return null}
      vines[id] = { id, fromPositionId, toPositionId }
      vineTargets.add(toPositionId)
    }
  }

  const normalized: WorkflowLayout = { version: 2, positionOrder, positions, vines }
  const sourceSlotHint = cleanText(raw.sourceSlotHint)

  if (sourceSlotHint) {normalized.sourceSlotHint = sourceSlotHint}

  return hasCycle(normalized) ? null : normalized
}

function hasCycle(layout: WorkflowLayout): boolean {
  const outgoing = new Map<string, string[]>()

  Object.values(layout.vines).forEach(vine => outgoing.set(vine.fromPositionId, [...(outgoing.get(vine.fromPositionId) ?? []), vine.toPositionId]))
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const visit = (id: string): boolean => {
    if (visiting.has(id)) {return true}
    if (visited.has(id)) {return false}
    visiting.add(id)

    if ((outgoing.get(id) ?? []).some(visit)) {return true}
    visiting.delete(id)
    visited.add(id)

    return false
  }

  return layout.positionOrder.some(visit)
}

export function migrateLegacyLayout(value: unknown): WorkflowLayout | null {
  if (!value || typeof value !== 'object') {return null}
  const brain = cleanText((value as { brain?: unknown }).brain)
  const body = (value as { body?: unknown }).body

  if (!brain || !Array.isArray(body)) {return null}
  const agents = body.map(cleanText).filter((id): id is string => Boolean(id))
  const layout = createWorkflowLayout(Math.max(agents.length + 1, 2))
  layout.sourceSlotHint = brain

  agents.forEach((agentId, index) => {
    const id = layout.positionOrder[index + 1]

    if (id) {
      layout.positions[id] = { ...layout.positions[id]!, occupant: { slot: brain, agentId } }
    }
  })

  return layout
}

export function assignWorkflowOccupant(layout: WorkflowLayout, positionId: string, occupant: WorkflowOccupant | null): WorkflowLayout {
  if (!layout.positions[positionId]) {return layout}
  const positions = Object.fromEntries(Object.entries(layout.positions).map(([id, position]) => [
    id,
    { ...position, occupant: occupant && id === positionId ? { ...occupant } : occupant && position.occupant && occupantKey(position.occupant) === occupantKey(occupant) ? null : position.occupant }
  ]))

  if (!occupant) {positions[positionId] = { ...positions[positionId]!, occupant: null }}

  return { ...layout, positions }
}

export function rehomeWorkflowOccupants(layout: WorkflowLayout, slot: string, agentIds: string[]): WorkflowLayout {
  if (!slot) {return layout}
  const available = new Set(agentIds)
  const seen = new Set<string>()
  let changed = layout.sourceSlotHint !== slot
  const positions = Object.fromEntries(layout.positionOrder.map(id => {
    const position = layout.positions[id]!
    const occupant = position.occupant

    if (!occupant || !available.has(occupant.agentId)) {return [id, position]}
    const key = occupant.botId ? `bot:${occupant.botId}` : `agent:${occupant.agentId}`
    const nextOccupant = seen.has(key) ? null : { ...occupant, slot }
    seen.add(key)
    changed ||= nextOccupant?.slot !== occupant.slot || nextOccupant === null

    return [id, changed ? { ...position, occupant: nextOccupant } : position]
  }))

  return changed ? { ...layout, sourceSlotHint: slot, positions } : layout
}

export function plugWorkflowVine(layout: WorkflowLayout, vineId: string, fromPositionId: string, toPositionId: string): WorkflowLayout {
  if (!vineId || fromPositionId === toPositionId || !layout.positions[fromPositionId] || !layout.positions[toPositionId]) {return layout}
  const vines = Object.fromEntries(Object.entries(layout.vines).filter(([id]) => id !== vineId))

  if (Object.values(vines).some(vine => vine.toPositionId === toPositionId)) {return layout}

  vines[vineId] = { id: vineId, fromPositionId, toPositionId }
  const next = { ...layout, vines }

  return hasCycle(next) ? layout : next
}

/** Moves one existing edge while preserving every other edge and position. */
export function moveWorkflowVine(layout: WorkflowLayout, vineId: string, fromPositionId: string, toPositionId: string): WorkflowLayout {
  return layout.vines[vineId]
    ? plugWorkflowVine(layout, vineId, fromPositionId, toPositionId)
    : layout
}

/** Replaces one target edge only when the proposed graph is valid. */
export function replaceWorkflowVine(layout: WorkflowLayout, vineId: string, fromPositionId: string, toPositionId: string): WorkflowLayout {
  const existing = Object.values(layout.vines).find(vine => vine.id !== vineId && vine.toPositionId === toPositionId)
  const base = existing ? unplugWorkflowVine(layout, existing.id) : layout
  const next = plugWorkflowVine(base, vineId, fromPositionId, toPositionId)

  return next === base ? layout : next
}

export function unplugWorkflowVine(layout: WorkflowLayout, vineId: string): WorkflowLayout {
  if (!layout.vines[vineId]) {return layout}
  const vines = { ...layout.vines }
  delete vines[vineId]

  return { ...layout, vines }
}

export function reorderWorkflowPositions(layout: WorkflowLayout, order: string[]): WorkflowLayout {
  return order.length === layout.positionOrder.length && new Set(order).size === order.length && order.every(id => layout.positions[id])
    ? { ...layout, positionOrder: [...order] }
    : layout
}

export function moveWorkflowPosition(layout: WorkflowLayout, positionId: string, at: { x: number; y: number }): WorkflowLayout {
  const position = layout.positions[positionId]
  if (!position || !Number.isFinite(at.x) || !Number.isFinite(at.y) || at.x < 0 || at.y < 0) {return layout}

  return { ...layout, positions: { ...layout.positions, [positionId]: { ...position, at: { x: at.x, y: at.y } } } }
}

export function tidyWorkflowPositions(layout: WorkflowLayout): WorkflowLayout {
  if (!Object.values(layout.positions).some(position => position.at)) {return layout}
  return {
    ...layout,
    positions: Object.fromEntries(Object.entries(layout.positions).map(([id, position]) => {
      const { at: _at, ...rest } = position
      return [id, rest]
    }))
  }
}

export function addWorkflowPosition(layout: WorkflowLayout): WorkflowLayout {
  const nextNumber = Math.max(1, ...layout.positionOrder.map(id => Number(id.match(/^position-(\d+)$/)?.[1] ?? 1))) + 1
  const id = `position-${nextNumber}`
  const position: WorkflowPosition = { id, label: `Position ${nextNumber}`, occupant: null }

  return { ...layout, positionOrder: [...layout.positionOrder, id], positions: { ...layout.positions, [id]: position } }
}

export function removeWorkflowPosition(layout: WorkflowLayout, positionId: string): WorkflowLayout {
  if (positionId === 'delegator' || !layout.positions[positionId]) {return layout}
  const positions = { ...layout.positions }
  delete positions[positionId]
  const vines = Object.fromEntries(Object.entries(layout.vines).filter(([, vine]) => vine.fromPositionId !== positionId && vine.toPositionId !== positionId))

  return { ...layout, positions, vines, positionOrder: layout.positionOrder.filter(id => id !== positionId) }
}

export function loadWorkflowLayout(): WorkflowLayout {
  try {
    const current = normalizeWorkflowLayout(JSON.parse(localStorage.getItem(WORKFLOW_LAYOUT_KEY) || 'null'))

    if (current) {return current}
    const legacy = migrateLegacyLayout(JSON.parse(localStorage.getItem(LEGACY_LAYOUT_KEY) || 'null'))

    if (legacy) {return legacy}
  } catch {
    // Storage is optional; a new in-memory workflow remains usable.
  }

  return createWorkflowLayout()
}

export function saveWorkflowLayout(layout: WorkflowLayout) {
  const normalized = normalizeWorkflowLayout(layout)

  if (!normalized) {return false}

  try {
    localStorage.setItem(WORKFLOW_LAYOUT_KEY, JSON.stringify(normalized))
    window.dispatchEvent(new CustomEvent(WORKFLOW_LAYOUT_EVENT, { detail: normalized }))

    return true
  } catch {
    return false
  }
}

export function loadWorkflowTaskLayouts(): Record<string, WorkflowLayout> {
  try {
    const raw = JSON.parse(localStorage.getItem(WORKFLOW_TASK_LAYOUTS_KEY) || '{}')

    if (!raw || typeof raw !== 'object') {return {}}

    return Object.fromEntries(Object.entries(raw).flatMap(([taskId, value]) => {
      const layout = normalizeWorkflowLayout(value)

      return layout ? [[taskId, layout]] : []
    }))
  } catch {
    return {}
  }
}

export function rememberWorkflowTaskLayout(taskId: string, layout: WorkflowLayout): boolean {
  const normalized = normalizeWorkflowLayout(layout)

  if (!taskId || !normalized) {return false}

  try {
    const snapshots = loadWorkflowTaskLayouts()
    snapshots[taskId] = structuredClone(normalized)
    localStorage.setItem(WORKFLOW_TASK_LAYOUTS_KEY, JSON.stringify(snapshots))

    return true
  } catch {
    return false
  }
}
