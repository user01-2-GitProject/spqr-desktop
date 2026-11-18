// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

const revealPane = vi.hoisted(() => vi.fn())

vi.mock('@hermes/plugin-sdk', async importOriginal => {
  const original = await importOriginal<typeof import('@hermes/plugin-sdk')>()

  return { ...original, host: { ...original.host, revealPane } }
})

vi.mock('@nanostores/react', () => ({ useStore: () => ({ positionOrder: [], positions: {}, version: 2, vines: {} }) }))

import { WorkflowMini } from './Workflow'

beforeEach(() => revealPane.mockClear())

test('the compact Workflow control reveals the companion column', () => {
  render(<WorkflowMini taskId={null} />)
  fireEvent.click(screen.getByRole('button', { name: /Current workflow/ }))
  expect(revealPane).toHaveBeenCalledWith('spqr:workflow')
})
