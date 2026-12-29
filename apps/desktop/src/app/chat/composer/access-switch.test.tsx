import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import type { HermesGateway } from '@/hermes'
import { $hermesConnected } from '@/store/spqr-engine'

import { AccessSwitch } from './access-switch'

function fakeGateway(request: (method: string, params?: Record<string, unknown>) => Promise<unknown>) {
  const handlers = new Set<(event: unknown) => void>()

  return {
    emit: (event: unknown) => handlers.forEach(handler => handler(event)),
    gateway: {
      onEvent: (handler: (event: unknown) => void) => {
        handlers.add(handler)

        return () => handlers.delete(handler)
      },
      request
    } as unknown as HermesGateway
  }
}

afterEach(() => {
  cleanup()
  $hermesConnected.set(false)
})

it('switches this chat to can edit and follows the engine', async () => {
  const request = vi.fn(async (_method: string, params?: Record<string, unknown>) => ({
    access: params?.access ?? 'read_only'
  }))

  const { emit, gateway } = fakeGateway(request)

  render(<AccessSwitch busy={false} cwd="/work" gateway={gateway} sessionId="s1" />)
  fireEvent.click(await screen.findByRole('switch', { name: 'Read only' }))

  expect((await screen.findByRole('switch', { name: 'Can edit' })).getAttribute('aria-checked')).toBe('true')
  expect(request).toHaveBeenLastCalledWith('session.access.set', { access: 'can_edit', cwd: '/work', session_id: 's1' })

  act(() => emit({ payload: { access: 'read_only' }, session_id: 'other', type: 'session.info' }))
  expect(screen.getByRole('switch', { name: 'Can edit' })).toBeTruthy()
  act(() => emit({ payload: { access: 'read_only' }, session_id: 's1', type: 'session.info' }))
  expect(screen.getByRole('switch', { name: 'Read only' })).toBeTruthy()
})

it('shows only its icon in a narrow chat, and leaves the row to Send while an answer runs', async () => {
  const { gateway } = fakeGateway(vi.fn(async () => ({ access: 'read_only' })))

  const { rerender } = render(<AccessSwitch busy={false} compact cwd="/work" gateway={gateway} sessionId="s1" />)

  expect((await screen.findByRole('switch', { name: 'Read only' })).textContent).toBe('')

  rerender(<AccessSwitch busy compact cwd="/work" gateway={gateway} sessionId="s1" />)
  expect(screen.queryByRole('switch')).toBeNull()
})

it('stays read only when the engine refuses, and is locked while an answer runs', async () => {
  const request = vi.fn(async (method: string) => {
    if (method === 'session.access.set') {
      throw new Error('Open a project folder first')
    }

    return { access: 'read_only' }
  })

  const { gateway } = fakeGateway(request)
  const view = render(<AccessSwitch busy={false} gateway={gateway} sessionId="s1" />)

  fireEvent.click(await screen.findByRole('switch', { name: 'Read only' }))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3))
  expect(screen.getByRole('switch', { name: 'Read only' })).toBeTruthy()

  view.rerender(<AccessSwitch busy gateway={gateway} sessionId="s1" />)
  expect((screen.getByRole('switch') as HTMLButtonElement).disabled).toBe(true)
})

it('says before the switch that changes could not be undone, and lets the user choose', async () => {
  const request = vi.fn(async (method: string, params?: Record<string, unknown>) =>
    method === 'session.undo.prepare'
      ? { problem: 'This folder is larger than 500 MB.' }
      : { access: params?.access ?? 'read_only' }
  )

  const sets = () => request.mock.calls.filter(([method]) => method === 'session.access.set')

  render(<AccessSwitch busy={false} cwd="/work" gateway={fakeGateway(request).gateway} sessionId="s1" />)
  fireEvent.click(await screen.findByRole('switch', { name: 'Read only' }))
  expect(await screen.findByText(/larger than 500 MB\..*can not show those changes or bring anything back/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Stay read only' }))
  expect(sets()).toEqual([])

  fireEvent.click(await screen.findByRole('switch', { name: 'Read only' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Let it edit anyway' }))
  await waitFor(() =>
    expect(sets()).toEqual([
      ['session.access.set', { access: 'can_edit', cwd: '/work', session_id: 's1', without_undo: true }]
    ])
  )
})

it('does not switch a chat the user has left while the copy was being saved', async () => {
  let done: (value: unknown) => void = () => undefined

  const request = vi.fn((method: string) =>
    method === 'session.undo.prepare'
      ? new Promise(resolve => (done = resolve))
      : Promise.resolve({ access: 'read_only' })
  )

  const view = render(<AccessSwitch busy={false} cwd="/work" gateway={fakeGateway(request).gateway} sessionId="s1" />)

  fireEvent.click(await screen.findByRole('switch', { name: 'Read only' }))
  expect((await screen.findByRole('switch', { name: /Saving a copy/ }) as HTMLButtonElement).disabled).toBe(true)
  view.unmount()
  await act(async () => done({ problem: null }))
  expect(request.mock.calls.filter(([method]) => method === 'session.access.set')).toEqual([])
})

it('is not shown on a Hermes backend', () => {
  $hermesConnected.set(true)

  const request = vi.fn()

  render(<AccessSwitch busy={false} gateway={fakeGateway(request).gateway} sessionId="s1" />)
  expect(screen.queryByRole('switch')).toBeNull()
  expect(request).not.toHaveBeenCalled()
})
