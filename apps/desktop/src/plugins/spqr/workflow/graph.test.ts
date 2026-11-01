import { describe, expect, it } from 'vitest'

import { orderPositionsByDepth } from './graph'
import { createWorkflowLayout, plugWorkflowVine } from './layout'

describe('workflow vineyard depth', () => {
  it('reads top-down, one rank per grapevine', () => {
    let layout = createWorkflowLayout(3)

    layout = plugWorkflowVine(layout, 'vine-position-2', 'delegator', 'position-2')
    layout = plugWorkflowVine(layout, 'vine-position-3', 'position-2', 'position-3')

    expect(orderPositionsByDepth(layout)).toEqual([
      { id: 'delegator', depth: 0 },
      { id: 'position-2', depth: 1 },
      { id: 'position-3', depth: 2 }
    ])
  })

  it('keeps unplanted positions on the root rank in their authored order', () => {
    expect(orderPositionsByDepth(createWorkflowLayout(3))).toEqual([
      { id: 'delegator', depth: 0 },
      { id: 'position-2', depth: 0 },
      { id: 'position-3', depth: 0 }
    ])
  })

  it('orders a branch before the next root rank', () => {
    let layout = createWorkflowLayout(3)

    layout = plugWorkflowVine(layout, 'vine-position-3', 'delegator', 'position-3')

    expect(orderPositionsByDepth(layout).map(entry => entry.id)).toEqual(['delegator', 'position-2', 'position-3'])
  })
})
