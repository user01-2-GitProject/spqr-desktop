import { beforeEach, describe, expect, it } from 'vitest'

import {
  addWorkflowPosition,
  assignWorkflowOccupant,
  createWorkflowLayout,
  loadWorkflowLayout,
  migrateLegacyLayout,
  moveWorkflowPosition,
  moveWorkflowVine,
  normalizeWorkflowLayout,
  plugWorkflowVine,
  replaceWorkflowVine,
  rehomeWorkflowOccupants,
  reorderWorkflowPositions,
  removeWorkflowPosition,
  saveWorkflowLayout,
  tidyWorkflowPositions,
  unplugWorkflowVine,
  WORKFLOW_LAYOUT_KEY
} from './layout'

describe('provider-neutral workflow layout', () => {
  beforeEach(() => localStorage.clear())

  it('moves a full agent identity between stable positions without renumbering them', () => {
    const initial = createWorkflowLayout(3)
    const occupant = { slot: 'caesar', agentId: 'codex' }
    const assigned = assignWorkflowOccupant(initial, 'position-2', occupant)
    const moved = assignWorkflowOccupant(assigned, 'delegator', occupant)

    expect(moved.positionOrder).toEqual(['delegator', 'position-2', 'position-3'])
    expect(moved.positions.delegator.occupant).toEqual(occupant)
    expect(moved.positions['position-2'].occupant).toBeNull()
  })

  it('keeps duplicate agent IDs from different slots distinct', () => {
    let layout = createWorkflowLayout(3)
    layout = assignWorkflowOccupant(layout, 'position-2', { slot: 'caesar', agentId: 'codex' })
    layout = assignWorkflowOccupant(layout, 'position-3', { slot: 'augustus', agentId: 'codex' })

    expect(layout.positions['position-2'].occupant?.slot).toBe('caesar')
    expect(layout.positions['position-3'].occupant?.slot).toBe('augustus')
  })

  it('re-homes saved occupants to one SPQR slot and removes credential-slot duplicates', () => {
    let layout = createWorkflowLayout(4)
    layout = assignWorkflowOccupant(layout, 'position-2', { slot: 'caesar', agentId: 'codex' })
    layout = assignWorkflowOccupant(layout, 'position-3', { slot: 'augustus', agentId: 'codex' })
    layout = assignWorkflowOccupant(layout, 'position-4', { slot: 'augustus', agentId: 'claude' })

    const next = rehomeWorkflowOccupants(layout, 'spqr-desktop', ['codex', 'claude'])

    expect(next.sourceSlotHint).toBe('spqr-desktop')
    expect(next.positions['position-2'].occupant).toEqual({ slot: 'spqr-desktop', agentId: 'codex' })
    expect(next.positions['position-3'].occupant).toBeNull()
    expect(next.positions['position-4'].occupant).toEqual({ slot: 'spqr-desktop', agentId: 'claude' })
  })

  it('adds, moves, and removes one vine without shifting other positions or edges', () => {
    let layout = createWorkflowLayout(4)
    layout = plugWorkflowVine(layout, 'vine-a', 'delegator', 'position-2')
    layout = plugWorkflowVine(layout, 'vine-b', 'delegator', 'position-3')
    layout = plugWorkflowVine(layout, 'vine-a', 'position-2', 'position-4')

    expect(layout.vines['vine-a']).toEqual({ id: 'vine-a', fromPositionId: 'position-2', toPositionId: 'position-4' })
    expect(layout.vines['vine-b'].toPositionId).toBe('position-3')

    const unchanged = plugWorkflowVine(layout, 'vine-c', 'delegator', 'position-3')
    expect(unchanged).toBe(layout)

    layout = unplugWorkflowVine(layout, 'vine-a')
    expect(layout.vines['vine-a']).toBeUndefined()
    expect(layout.positionOrder).toEqual(['delegator', 'position-2', 'position-3', 'position-4'])
  })

  it('cuts one vine and leaves every other vine and position identical', () => {
    let layout = createWorkflowLayout(4)
    layout = plugWorkflowVine(layout, 'a', 'delegator', 'position-2')
    layout = plugWorkflowVine(layout, 'b', 'delegator', 'position-3')
    layout = plugWorkflowVine(layout, 'c', 'position-2', 'position-4')
    const rest = { ...layout.vines.b }
    const order = [...layout.positionOrder]
    const cut = unplugWorkflowVine(layout, 'a')

    expect(cut.vines.a).toBeUndefined()
    expect(cut.vines.b).toEqual(rest)
    expect(cut.vines.c).toEqual(layout.vines.c)
    expect(cut.positionOrder).toEqual(order)
  })

  it('moves one vine endpoint without changing the remaining edges', () => {
    let layout = createWorkflowLayout(4)
    layout = plugWorkflowVine(layout, 'a', 'delegator', 'position-2')
    layout = plugWorkflowVine(layout, 'b', 'delegator', 'position-3')
    const moved = moveWorkflowVine(layout, 'a', 'position-3', 'position-4')

    expect(moved.vines.a).toEqual({ id: 'a', fromPositionId: 'position-3', toPositionId: 'position-4' })
    expect(moved.vines.b).toEqual(layout.vines.b)
    expect(moved.positionOrder).toEqual(layout.positionOrder)
  })

  it('keeps both vines when replacing an occupied target would create a cycle', () => {
    let layout = createWorkflowLayout(4)
    layout = plugWorkflowVine(layout, 'a', 'delegator', 'position-2')
    layout = plugWorkflowVine(layout, 'b', 'position-3', 'position-4')
    layout = plugWorkflowVine(layout, 'c', 'position-4', 'delegator')

    expect(replaceWorkflowVine(layout, 'a', 'delegator', 'position-4')).toBe(layout)
    expect(layout.vines.b).toEqual({ id: 'b', fromPositionId: 'position-3', toPositionId: 'position-4' })
  })

  it('rejects self-vines, cycles, and malformed layouts', () => {
    let layout = createWorkflowLayout(3)
    layout = plugWorkflowVine(layout, 'a', 'delegator', 'position-2')
    layout = plugWorkflowVine(layout, 'b', 'position-2', 'position-3')

    expect(plugWorkflowVine(layout, 'c', 'position-3', 'delegator')).toBe(layout)
    expect(plugWorkflowVine(layout, 'c', 'delegator', 'delegator')).toBe(layout)
    expect(normalizeWorkflowLayout({ ...layout, positionOrder: ['delegator', 'delegator'] })).toBeNull()
    expect(normalizeWorkflowLayout({
      ...layout,
      vines: {
        a: { id: 'a', fromPositionId: 'delegator', toPositionId: 'position-2' },
        duplicate: { id: 'duplicate', fromPositionId: 'position-3', toPositionId: 'position-2' }
      }
    })).toBeNull()
  })

  it('reorders presentation without changing position identity or vines', () => {
    let layout = createWorkflowLayout(3)
    layout = plugWorkflowVine(layout, 'a', 'delegator', 'position-2')
    const reordered = reorderWorkflowPositions(layout, ['position-3', 'delegator', 'position-2'])

    expect(reordered.positionOrder).toEqual(['position-3', 'delegator', 'position-2'])
    expect(reordered.vines).toEqual(layout.vines)
  })

  it('adds and removes a position with only its incident vines', () => {
    let layout = createWorkflowLayout(4)
    layout = plugWorkflowVine(layout, 'a', 'delegator', 'position-2')
    layout = plugWorkflowVine(layout, 'b', 'position-2', 'position-3')
    layout = plugWorkflowVine(layout, 'c', 'delegator', 'position-4')
    const added = addWorkflowPosition(layout)
    expect(added.positionOrder.at(-1)).toBe('position-5')
    const removed = removeWorkflowPosition(added, 'position-2')
    expect(removed.vines).toEqual({ c: layout.vines.c })
    expect(removed.positionOrder).toEqual(['delegator', 'position-3', 'position-4', 'position-5'])
    expect(removeWorkflowPosition(removed, 'delegator')).toBe(removed)
  })

  it('keeps optional bot identity distinct from its underlying agent', () => {
    const layout = assignWorkflowOccupant(createWorkflowLayout(2), 'position-2', { slot: 'codex', agentId: 'claude', botId: 'scribe' })
    expect(normalizeWorkflowLayout(layout)?.positions['position-2']?.occupant).toEqual({ slot: 'codex', agentId: 'claude', botId: 'scribe' })
  })

  it('migrates legacy bodies but does not guess the delegator occupant', () => {
    const migrated = migrateLegacyLayout({ brain: 'caesar', body: ['codex', 'claude'] })!

    expect(migrated.sourceSlotHint).toBe('caesar')
    expect(migrated.positions.delegator.occupant).toBeNull()
    expect(migrated.positions['position-2'].occupant).toEqual({ slot: 'caesar', agentId: 'codex' })
    expect(migrated.positions['position-3'].occupant).toEqual({ slot: 'caesar', agentId: 'claude' })
    expect(migrated.vines).toEqual({})
  })

  it('round-trips v2 without deleting the legacy key', () => {
    localStorage.setItem('spqr-bridge:hierarchy:v1', JSON.stringify({ brain: 'caesar', body: ['codex'] }))
    const migrated = loadWorkflowLayout()

    expect(saveWorkflowLayout(migrated)).toBe(true)
    expect(JSON.parse(localStorage.getItem(WORKFLOW_LAYOUT_KEY)!)).toEqual(migrated)
    expect(localStorage.getItem('spqr-bridge:hierarchy:v1')).not.toBeNull()
  })

  it('accepts optional finite coordinates, moves a tile, and tidies without changing the graph', () => {
    const layout = plugWorkflowVine(createWorkflowLayout(2), 'a', 'delegator', 'position-2')
    const moved = moveWorkflowPosition(layout, 'position-2', { x: 120, y: 340 })

    expect(normalizeWorkflowLayout(moved)?.positions['position-2'].at).toEqual({ x: 120, y: 340 })
    expect(tidyWorkflowPositions(moved).positions['position-2'].at).toBeUndefined()
    expect(tidyWorkflowPositions(moved).vines).toEqual(layout.vines)
    expect(normalizeWorkflowLayout({ ...layout, positions: { ...layout.positions, delegator: { ...layout.positions.delegator, at: { x: NaN, y: 0 } } } })).toBeNull()
  })
})
