import { expect, test } from 'vitest'

import { fixtureForRoom, fixturesByRoom, readActivity } from './activity'
import { itemFor } from './items/catalog'
import { createForumWorld } from './model/forum'

const online = { available: true, bridgeOnline: true, fixtureRole: null, destinationSealed: false }

test('shuts the gates for everyone when the bridge is down', () => {
  const reading = readActivity({ ...online, bridgeOnline: false, taskState: 'running' })

  expect(reading.posture).toBe('clausus')
  expect(reading.atFixture).toBe(false)
  expect(reading.reason).toContain('Rubicon')
})

test('hides an agent that is not in the roster', () => {
  expect(readActivity({ ...online, available: false, taskState: null }).posture).toBe('absens')
})

test('idles an available agent with no duty at the fountains', () => {
  const reading = readActivity({ ...online, taskState: null })

  expect(reading.posture).toBe('disponibilis')
  expect(reading.role).toBe('idle')
  expect(reading.atFixture).toBe(true)
})

test('puts a queued or running duty to work at its room fixture', () => {
  for (const state of ['queued', 'running']) {
    const reading = readActivity({ ...online, taskState: state, fixtureRole: 'records' })

    expect(reading.posture, state).toBe('laborans')
    expect(reading.role, state).toBe('records')
    expect(reading.atFixture, state).toBe(true)
  }
})

test('steps clear of the fixture when a duty completes', () => {
  const reading = readActivity({ ...online, taskState: 'succeeded', fixtureRole: 'records' })

  expect(reading.posture).toBe('perfectus')
  expect(reading.atFixture).toBe(false)
})

test('keeps a failed duty standing at the fixture that failed', () => {
  for (const state of ['failed', 'timed_out']) {
    const reading = readActivity({ ...online, taskState: state, fixtureRole: 'dispatch' })

    expect(reading.posture, state).toBe('impeditus')
    expect(reading.atFixture, state).toBe(true)
  }
})

test('returns a countermanded duty to the court', () => {
  const reading = readActivity({ ...online, taskState: 'cancelled' })

  expect(reading.posture).toBe('vacans')
  expect(reading.atFixture).toBe(false)
})

test('leaves an interrupted agent without a duty', () => {
  const reading = readActivity({ ...online, taskState: 'interrupted' })

  expect(reading.posture).toBe('solitarius')
  expect(reading.atFixture).toBe(false)
})

test('marks usage exhaustion as a hard stop that waits on Jimmy', () => {
  for (const state of ['usage_exhausted', 'usage_stopped']) {
    const reading = readActivity({ ...online, taskState: state })

    expect(reading.posture, state).toBe('defessus')
    expect(reading.reason, state).toMatch(/cleared/i)
  }
})

test('shows a spent lineage refusing further duties', () => {
  for (const state of ['round_cap_reached', 'retry_cap_reached', 'no_progress']) {
    expect(readActivity({ ...online, taskState: state }).posture, state).toBe('recusat')
  }
})

test('reports a sealed destination as blocked rather than working', () => {
  const reading = readActivity({ ...online, taskState: 'running', fixtureRole: 'records', destinationSealed: true })

  expect(reading.posture).toBe('impeditus')
  expect(reading.reason).toContain('ostium clausum')
})

test('never silently idles an unrecognised state', () => {
  const reading = readActivity({ ...online, taskState: 'sideways' })

  expect(reading.posture).toBe('incognitus')
  expect(reading.reason).toContain('sideways')
})

test('resolves the real fixture standing in each authored room', () => {
  const world = createForumWorld(1)
  const byDesign = world.zoneIdByDesignId

  const cases: Array<[string, string]> = [
    ['curia', 'council-table'],
    ['basilica', 'assembly-table'],
    ['tabularium', 'scroll-shelves'],
    ['praetorium', 'command-table'],
    ['atrium', 'statue-plinth'],
    ['west-garden', 'fountain'],
    ['east-garden', 'fountain']
  ]

  for (const [designId, expectedType] of cases) {
    const zoneId = byDesign[designId]

    expect(zoneId, designId).toBeDefined()

    const fixture = fixtureForRoom(world.projection, zoneId ?? '')

    expect(fixture?.type, designId).toBe(expectedType)
  }
})

test('every resolved fixture has a catalog definition', () => {
  const world = createForumWorld(1)
  const grouped = fixturesByRoom(world.projection)

  expect(Object.keys(grouped).length).toBeGreaterThanOrEqual(7)

  for (const props of Object.values(grouped)) {
    for (const prop of props) {
      expect(itemFor(prop.type), prop.type).not.toBeNull()
    }
  }
})
