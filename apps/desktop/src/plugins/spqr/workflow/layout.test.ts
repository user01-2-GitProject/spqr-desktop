import { beforeEach, describe, expect, it } from 'vitest'

import {
  assignWorkflowOccupant,
  createWorkflowLayout,
  loadWorkflowLayout,
  migrateLegacyLayout,
  normalizeWorkflowLayout,
  plugWorkflowVine,
  reorderWorkflowPositions,
  saveWorkflowLayout,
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

  it('plugs, moves, replaces, and removes vines without shifting unrelated positions', () => {
    let layout = createWorkflowLayout(4)
    layout = plugWorkflowVine(layout, 'vine-a', 'delegator', 'position-2')
    layout = plugWorkflowVine(layout, 'vine-b', 'delegator', 'position-3')
    layout = plugWorkflowVine(layout, 'vine-a', 'position-2', 'position-4')

    expect(layout.vines['vine-a']).toEqual({ id: 'vine-a', fromPositionId: 'position-2', toPositionId: 'position-4' })
    expect(layout.vines['vine-b'].toPositionId).toBe('position-3')

    layout = plugWorkflowVine(layout, 'vine-c', 'delegator', 'position-3')
    expect(layout.vines['vine-b']).toBeUndefined()
    expect(layout.vines['vine-c']).toBeTruthy()

    layout = unplugWorkflowVine(layout, 'vine-a')
    expect(layout.vines['vine-a']).toBeUndefined()
    expect(layout.positionOrder).toEqual(['delegator', 'position-2', 'position-3', 'position-4'])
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

  it('migrates legacy bodies but does not guess the delegator occupant', () => {
    const migrated = migrateLegacyLayout({ brain: 'caesar', body: ['codex', 'claude'] })!

    expect(migrated.sourceSlotHint).toBe('caesar')
    expect(migrated.positions.delegator.occupant).toBeNull()
    expect(migrated.positions['position-2'].occupant).toEqual({ slot: 'caesar', agentId: 'codex' })
    expect(migrated.positions['position-3'].occupant).toEqual({ slot: 'caesar', agentId: 'claude' })
  })

  it('round-trips v2 without deleting the legacy key', () => {
    localStorage.setItem('spqr-bridge:hierarchy:v1', JSON.stringify({ brain: 'caesar', body: ['codex'] }))
    const migrated = loadWorkflowLayout()

    expect(saveWorkflowLayout(migrated)).toBe(true)
    expect(JSON.parse(localStorage.getItem(WORKFLOW_LAYOUT_KEY)!)).toEqual(migrated)
    expect(localStorage.getItem('spqr-bridge:hierarchy:v1')).not.toBeNull()
  })
})
