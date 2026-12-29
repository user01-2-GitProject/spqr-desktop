import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { AgentSwitches } from './AgentSwitches'
import type { AgentSwitches as AgentList, AgentSwitch, AgentSwitchApi } from './types'

afterEach(cleanup)

const agent = (id: string, state: AgentSwitch['state'], more: Partial<AgentSwitch> = {}): AgentSwitch =>
  ({ id, state, usageKnown: true, programMissing: false, unconfined: false, ...more })

const list: AgentList = {
  agents: [
    agent('agy', 'not_set_up', { programMissing: true, usageKnown: false }),
    agent('codex', 'out_of_usage'),
    agent('hermes', 'off', { unconfined: true }),
    agent('opencode', 'off'),
    agent('puq', 'on')
  ]
}

function show(first: AgentList = list, set: AgentSwitchApi['set'] = vi.fn(async () => first)) {
  const api = { list: vi.fn(async () => first), set }
  const onSwitched = vi.fn()
  render(<AgentSwitches api={api} onSwitched={onSwitched} />)

  return { api, onSwitched }
}

const toggle = (name: string) => screen.getByRole('switch', { name }) as HTMLButtonElement
const row = (name: string) => within(toggle(name).closest('li')!)

test('lists every agent with its state in plain words', async () => {
  show()
  await screen.findByRole('switch', { name: 'puq' })

  expect(screen.getAllByRole('switch').map(item => [item.getAttribute('aria-label'), item.getAttribute('aria-checked')])).toEqual([
    ['agy', 'false'], ['codex', 'false'], ['hermes', 'false'], ['opencode', 'false'], ['puq', 'true']
  ])
  expect(row('puq').getByText('On')).toBeTruthy()
  expect(row('opencode').getByText('Off')).toBeTruthy()
  expect(row('codex').getByText('Out of usage')).toBeTruthy()
  expect(row('codex').getByText(/try again.*never uses paid credit/)).toBeTruthy()
  expect(row('hermes').getByText(/not locked into a folder/i)).toBeTruthy()
  expect(row('agy').getByText('Not set up')).toBeTruthy()
  expect(row('agy').getByText(/program is not installed/)).toBeTruthy()
  expect(toggle('agy').disabled).toBe(true)
  expect(screen.getByText(/no new jobs.*running goes on/i)).toBeTruthy()
  expect(screen.getByText(/does not tell.*signed in/)).toBeTruthy()
})

test('a click switches at once and waits for the bridge', async () => {
  let answer!: (value: AgentList) => void
  const { api, onSwitched } = show(list, vi.fn(() => new Promise<AgentList>(resolve => {answer = resolve})))
  await screen.findByRole('switch', { name: 'puq' })

  fireEvent.click(toggle('puq'))
  expect(api.set).toHaveBeenCalledWith('puq', false)
  expect(toggle('puq').getAttribute('aria-checked')).toBe('false')
  expect(toggle('puq').disabled).toBe(true)
  expect(row('puq').getByText('Switching…')).toBeTruthy()
  expect(onSwitched).not.toHaveBeenCalled()

  answer({ agents: [agent('puq', 'off')] })
  await waitFor(() => expect(row('puq').getByText('Off')).toBeTruthy())
  expect(toggle('puq').disabled).toBe(false)
  expect(onSwitched).toHaveBeenCalledTimes(1)
})

test('a switch the bridge refuses goes back and shows the reason', async () => {
  show(list, vi.fn(async () => {throw new Error("Error invoking remote method 'spqr:agents:set': Error: cannot enable 'opencode': not found")}))
  await screen.findByRole('switch', { name: 'opencode' })

  fireEvent.click(toggle('opencode'))

  expect((await row('opencode').findByRole('alert')).textContent).toBe("opencode was not switched: cannot enable 'opencode': not found")
  await waitFor(() => expect(toggle('opencode').disabled).toBe(false))
  expect(toggle('opencode').getAttribute('aria-checked')).toBe('false')
})

test('each switch names the exact change its click makes, which the preload checks', async () => {
  show()
  await screen.findByRole('switch', { name: 'puq' })

  expect(toggle('puq').dataset.spqrAgentSwitch).toBe('puq:off')
  expect(toggle('codex').dataset.spqrAgentSwitch).toBe('codex:on')
})

test('without switches it says why, and Refresh shows a change made elsewhere', async () => {
  const { api } = show({ agents: [], problem: 'This is an older version of Rubicon.' })

  expect(await screen.findByText('This is an older version of Rubicon.')).toBeTruthy()
  expect(screen.queryAllByRole('switch')).toEqual([])
  expect(screen.queryByText(/no new jobs/i)).toBeNull()

  api.list.mockResolvedValue({ agents: [agent('puq', 'on', { usageKnown: false })], note: 'Rubicon is not running.' })
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByRole('switch', { name: 'puq' })).toBeTruthy()
  expect(row('puq').getByText(/can not see whether it has usage left/)).toBeTruthy()
  expect(screen.queryByText('This is an older version of Rubicon.')).toBeNull()
})
