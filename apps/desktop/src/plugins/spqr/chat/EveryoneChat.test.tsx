// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

import { EveryoneChat } from './EveryoneChat'
import type { GroupChatTransport } from './EveryoneChat'

/**
 * A stand-in for the plugin host: it records the session RPC the pane sends
 * and lets a test push gateway events back in, so the behaviour under test is
 * the real component without a live engine.
 */

interface Call {
  method: string
  params: Record<string, unknown>
}

type Listener = (event: Record<string, unknown>) => void
type Route = (params: Record<string, unknown>) => unknown
type Transport = GroupChatTransport & {
  calls: Call[]
  emit: (type: string, event: Record<string, unknown>) => void
}

const BRAINS = {
  providers: [
    { name: 'Opencode', slug: 'opencode' },
    { name: 'Omp', slug: 'omp' },
    { name: 'Claude', slug: 'claude' }
  ]
}

const room = (participants: unknown) => ({
  info: { kind: 'group', participant_state: {}, participants },
  message_count: 0,
  messages: [],
  session_id: 'rt-1',
  stored_session_id: 'st-1'
})

function fakeTransport(routes: Record<string, Route | unknown> = {}) {
  const calls: Call[] = []
  const listeners = new Map<string, Set<Listener>>()

  const request = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
    calls.push({ method, params })

    const value = typeof routes[method] === 'function' ? (routes[method] as Route)(params) : routes[method]

    if (value instanceof Error) {
      throw value
    }

    if (value !== undefined) {
      return value
    }

    if (method === 'model.options') { return BRAINS }
    if (method === 'session.create') { return room(params.participants) }
    if (method === 'prompt.submit') { return { status: 'streaming', user_row_id: 1 } }

    throw new Error(`unrouted ${method}`)
  })

  const onEvent = (type: string, listener: Listener) => {
    const set = listeners.get(type) ?? new Set<Listener>()
    listeners.set(type, set)
    set.add(listener)

    return () => { set.delete(listener) }
  }

  const emit = (type: string, event: Record<string, unknown>) => {
    for (const listener of listeners.get(type) ?? []) {
      listener({ session_id: 'rt-1', type, ...event })
    }
  }

  return { calls, emit, onEvent, request } as unknown as Transport
}

const bridge = { agents: vi.fn(), get: vi.fn(), start: vi.fn(), status: vi.fn() }

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  ;(window as unknown as { hermesDesktop?: unknown }).hermesDesktop = { spqrBridge: bridge }
})

/** Pick brains and submit one turn, which is how every scenario starts a room. */
async function openRoom(transport: Transport, members: string[], text: string) {
  for (const member of members) {
    fireEvent.click(await screen.findByLabelText(member))
  }

  fireEvent.change(screen.getByLabelText('Message everyone'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

test('submits through the session RPC, never through the Bridge task API', async () => {
  const transport = fakeTransport()

  render(<EveryoneChat transport={transport} />)

  await openRoom(transport, ['Opencode', 'Omp'], 'hello everyone')

  await waitFor(() => expect(transport.calls.some(call => call.method === 'prompt.submit')).toBe(true))

  const methods = transport.calls.map(call => call.method)

  expect(methods).toContain('session.create')
  expect(transport.calls.find(call => call.method === 'session.create')?.params).toMatchObject({
    kind: 'group',
    participants: ['opencode', 'omp']
  })
  expect(transport.calls.find(call => call.method === 'prompt.submit')?.params).toEqual({
    session_id: 'rt-1',
    text: 'hello everyone'
  })

  // The old path fanned the turn out as Bridge tasks; none of it may run now.
  expect(methods.some(method => method.startsWith('bridge.'))).toBe(false)
  expect(bridge.status).not.toHaveBeenCalled()
  expect(bridge.agents).not.toHaveBeenCalled()
  expect(bridge.start).not.toHaveBeenCalled()
  expect(bridge.get).not.toHaveBeenCalled()
})

test('restores the same group session when the pane remounts', async () => {
  const first = fakeTransport()

  const view = render(<EveryoneChat transport={first} />)

  await openRoom(first, ['Opencode', 'Omp'], 'hello everyone')
  await waitFor(() => expect(first.calls.some(call => call.method === 'prompt.submit')).toBe(true))
  act(() => {
    first.emit('message.complete', { payload: { status: 'complete', text: '**opencode**\nhi there' } })
  })
  view.unmount()

  const second = fakeTransport({
    'session.resume': {
      info: { kind: 'group', participants: ['opencode', 'omp'] },
      messages: [
        { content: 'hello everyone', role: 'user', row: 1 },
        { content: '**opencode**\nhi there', role: 'assistant', row: 2 }
      ],
      session_id: 'rt-2',
      stored_session_id: 'st-1'
    }
  })

  render(<EveryoneChat transport={second} />)

  await waitFor(() =>
    expect(second.calls.find(call => call.method === 'session.resume')?.params).toEqual({ session_id: 'st-1' })
  )

  expect(await screen.findByText('hi there')).toBeTruthy()
  expect(screen.getByText('hello everyone')).toBeTruthy()
  // Reattached, not recreated: a remount must not fork a second room.
  expect(second.calls.some(call => call.method === 'session.create')).toBe(false)
})

test('remembers the chosen participants across a remount', async () => {
  const first = fakeTransport()

  const view = render(<EveryoneChat transport={first} />)

  fireEvent.click(await screen.findByLabelText('Opencode'))
  fireEvent.click(screen.getByLabelText('Omp'))
  view.unmount()

  const second = fakeTransport()

  render(<EveryoneChat transport={second} />)

  expect(((await screen.findByLabelText('Opencode')) as HTMLInputElement).checked).toBe(true)
  expect((screen.getByLabelText('Omp') as HTMLInputElement).checked).toBe(true)
  expect((screen.getByLabelText('Claude') as HTMLInputElement).checked).toBe(false)
})

test('locks sending and membership while a round is running', async () => {
  const transport = fakeTransport()

  render(<EveryoneChat transport={transport} />)
  await openRoom(transport, ['Opencode'], 'hello everyone')
  await waitFor(() => expect(transport.calls.some(call => call.method === 'prompt.submit')).toBe(true))

  // Mid-round: one turn in flight, no way to send a second or edit the roster.
  const sending = screen.getByRole('button', { name: 'Answering…' })

  expect((sending as HTMLButtonElement).disabled).toBe(true)
  expect(screen.queryByLabelText('Claude')).toBeNull()
  expect((screen.getByRole('button', { name: 'New group' }) as HTMLButtonElement).disabled).toBe(true)

  fireEvent.click(sending)
  expect(transport.calls.filter(call => call.method === 'prompt.submit')).toHaveLength(1)

  act(() => {
    transport.emit('message.complete', { payload: { status: 'complete', text: '**opencode**\nhi there' } })
  })

  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'New group' }) as HTMLButtonElement).disabled).toBe(false)
  )
  expect(await screen.findByText('hi there')).toBeTruthy()
})

test('shows the failed participant beside the answers that survived', async () => {
  const transport = fakeTransport()

  const view = render(<EveryoneChat transport={transport} />)
  await openRoom(transport, ['Opencode', 'Omp'], 'hello everyone')
  await waitFor(() => expect(transport.calls.some(call => call.method === 'prompt.submit')).toBe(true))

  const round = '**opencode**\nhello from opencode\n\n**omp**\nOmp could not answer: boom'

  act(() => {
    transport.emit('message.start', { payload: {} })
    transport.emit('message.delta', { payload: { text: '\n**opencode**\nhello from opencode\n\n**omp**\n' } })
    transport.emit('message.delta', { payload: { text: 'Omp could not answer: boom' } })
    transport.emit('error', { payload: { message: 'Omp could not answer: boom' } })
    transport.emit('message.complete', { payload: { status: 'error', text: round } })
  })

  expect(await screen.findByText('hello from opencode')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toContain('Omp could not answer: boom')

  const failed = view.container.querySelector('.spqr-everyone-said[data-failed="true"]')

  expect(failed?.textContent).toContain('Omp could not answer: boom')
  expect(view.container.querySelectorAll('.spqr-everyone-said[data-failed="true"]')).toHaveLength(1)
})
