import { describe, expect, it } from 'vitest'

import { jobsToRefresh, readForumItemSignals } from './item-signals'

const status = { configDir: '', repo: '', daemonRunning: true, scriptFound: true, slots: [] }
const job = (state: string) => ({ slot: 'codex', task_id: state, agent_id: 'a', task: '', workspace: '', access: 'read_only', created_at: 1, state, terminal: false })

describe('Forum item signal readings', () => {
  it('keeps unavailable values unknown', () => {
    const readings = readForumItemSignals(null)
    expect(readings['vesta-hearth']?.state).toBe('unknown')
    expect(readings.album?.state).toBe('unknown')
    expect(readings.album?.title).toContain('unknown')
    expect(readings.clepsydra?.state).toBe('unknown')
    expect(readings.rostra?.state).toBe('unknown')
    expect(readings.signa?.state).toBe('unknown')
    expect(readings['miliarium-aureum']?.state).toBe('unknown')
    expect(readings['miliarium-aureum']?.display).toBe('?')
    expect(readings.signaculum?.state).toBe('unknown')
    expect(readings.capsae?.state).toBe('unknown')
    expect(readings.urna?.state).toBe('unknown')
    expect(readings['acta-diurna']?.state).toBe('unknown')
  })

  it('keeps the gazette unknown before the first Bridge poll even when chat exists', () => {
    // The chat store is local, but until a poll proves the session is live the
    // gazette must not claim a count it has not confirmed.
    const now = new Date(2026, 10, 11, 12).getTime()
    expect(readForumItemSignals(null, 0, [now], now)['acta-diurna']?.state).toBe('unknown')

    const readings = readForumItemSignals({ status, jobs: [] }, 0, [now], now)
    expect(readings['acta-diurna']?.state).toBe('posted')
    expect(readings['acta-diurna']?.title).toContain('1 Forum message since SPQR opened')
  })

  it.each([[true, true, 'lit'], [false, true, 'cold'], [true, false, 'cold']] as const)(
    'binds the hearth to daemon/script availability (%s, %s)', (daemonRunning, scriptFound, expected) => {
      expect(readForumItemSignals({ status: { ...status, daemonRunning, scriptFound }, jobs: [] })['vesta-hearth']?.state).toBe(expected)
    }
  )

  it('keeps one failed source unknown without blanking the others', () => {
    // A failed status read leaves the hearth unknown, but the job list is still
    // a confirmed fact and must keep reporting.
    const noStatus = readForumItemSignals({ jobs: [job('queued')] })
    expect(noStatus['vesta-hearth']?.state).toBe('unknown')
    expect(noStatus.album?.state).toBe('one')

    // A failed jobs read is the reverse: just the job-derived fixtures go unknown.
    const noJobs = readForumItemSignals({ status })
    expect(noJobs['vesta-hearth']?.state).toBe('lit')
    expect(noJobs.album?.state).toBe('unknown')
    expect(noJobs.clepsydra?.state).toBe('unknown')
    expect(noJobs['miliarium-aureum']?.state).toBe('unknown')
    expect(noJobs['miliarium-aureum']?.display).toBe('?')
    expect(noJobs.signaculum?.state).toBe('unknown')
  })

  it.each([[0, 'zero'], [1, 'one'], [2, 'two'], [3, 'many']] as const)('counts queued/running tasks: %i', (count, expected) => {
    const active = Array.from({ length: count }, (_, index) => job(index === 1 ? 'running' : 'queued'))
    const readings = readForumItemSignals({ status, jobs: [...active, job('complete')] })
    expect(readings.album?.state).toBe(expected)
    expect(readings.album?.title).toContain(count === 0 ? 'No tasks' : `${count} `)
  })

  it('titles job counts as tasks started from SPQR Desktop, not all Bridge jobs', () => {
    expect(readForumItemSignals({ status, jobs: [] }).album?.title).toContain('started from SPQR Desktop')
    expect(readForumItemSignals({ status, jobs: [job('queued')] }).album?.title).toContain('started from SPQR Desktop')
    expect(readForumItemSignals({ status, jobs: [job('queued')] }).clepsydra?.title).toContain('started from SPQR Desktop')
    expect(readForumItemSignals({ status, jobs: [] }).signaculum?.title).toContain('started from SPQR Desktop')
  })

  it('leaves jobs started outside SPQR Desktop out of the desktop counts and the write seal', () => {
    const outside = { ...job('running'), task_id: 'outside', access: 'unknown', created_at: 0 }
    const readings = readForumItemSignals({ status, jobs: [outside, job('running')], oldestRunning: { task_id: 'running', agent_id: 'a', state: 'running', terminal: false, started_at: 0, timeout_seconds: 100 } }, undefined, undefined, 10_000)

    expect(readings.album?.state).toBe('one')
    expect(readings.clepsydra?.state).toBe('full')
    expect(readForumItemSignals({ status, jobs: [outside] }).clepsydra?.state).toBe('dry')
  })

  it('shows dry when no task is running and unknown when running duration is missing', () => {
    expect(readForumItemSignals({ status, jobs: [job('queued')] }).clepsydra?.state).toBe('dry')
    expect(readForumItemSignals({ status, jobs: [job('running')] }).clepsydra?.state).toBe('unknown')
  })

  it.each([[5, 'full'], [40, 'draining-3'], [60, 'draining-2'], [80, 'draining-1'], [110, 'empty']] as const)(
    'shows water level from a finished task duration (%i seconds)', (duration, expected) => {
      const running = { task_id: 'running', agent_id: 'a', state: 'running', terminal: false, duration_seconds: duration }
      const readings = readForumItemSignals({ status, jobs: [job('running')], oldestRunning: running, maxTimeoutSeconds: 100 })
      expect(readings.clepsydra?.state).toBe(expected)
    }
  )

  it('reads a running task’s level from started_at when duration_seconds is null', () => {
    // This is the shape the bridge really returns for a running job: started_at
    // is set, finished_at (and therefore duration_seconds) is still null.
    const now = new Date(2026, 10, 11, 12).getTime()
    const running = { task_id: 'running', agent_id: 'a', state: 'running', terminal: false, started_at: now / 1000 - 40, duration_seconds: null }
    const readings = readForumItemSignals({ status, jobs: [job('running')], oldestRunning: running, maxTimeoutSeconds: 100 }, undefined, undefined, now)

    expect(readings.clepsydra?.state).toBe('draining-3')
    expect(readings.clepsydra?.title).toContain('40 of 100 seconds')
  })

  it('uses the task’s own timeout before the roster maximum', () => {
    const now = new Date(2026, 10, 11, 12).getTime()
    const running = { task_id: 'running', agent_id: 'a', state: 'running', terminal: false, started_at: now / 1000 - 30, timeout_seconds: 60, duration_seconds: null }
    const readings = readForumItemSignals({ status, jobs: [job('running')], oldestRunning: running, maxTimeoutSeconds: 600 }, undefined, undefined, now)

    expect(readings.clepsydra?.state).toBe('draining-2')
    expect(readings.clepsydra?.title).toContain('30 of 60 seconds')
  })

  it('stays unknown when a running task has neither started_at nor duration', () => {
    const running = { task_id: 'running', agent_id: 'a', state: 'running', terminal: false, duration_seconds: null }
    const readings = readForumItemSignals({ status, jobs: [job('running')], oldestRunning: running, maxTimeoutSeconds: 100 })
    expect(readings.clepsydra?.state).toBe('unknown')
  })

  it('ignores a running detail that belongs to another task', () => {
    const running = { task_id: 'some-other-task', agent_id: 'a', state: 'running', terminal: false, started_at: 1, duration_seconds: null }
    const readings = readForumItemSignals({ status, jobs: [job('running')], oldestRunning: running, maxTimeoutSeconds: 100 })
    expect(readings.clepsydra?.state).toBe('unknown')
  })

  it('uses emperor and Brain state for the Pulvinar seat', () => {
    expect(readForumItemSignals({ status, jobs: [], rostra: null }).rostra?.state).toBe('unknown')
    expect(readForumItemSignals({ status, jobs: [], rostra: { emperorName: 'Augustus', brainSlot: '' } }).rostra?.state).toBe('empty')
    expect(readForumItemSignals({ status, jobs: [], rostra: { emperorName: 'Augustus', brainSlot: 'codex' } }).rostra?.title).toContain('codex')
  })

  it.each([[0, 'zero'], [1, 'one'], [2, 'two'], [3, 'three'], [4, 'four'], [5, 'five'], [6, 'many']] as const)(
    'counts enabled roster agents: %i', (enabledAgents, expected) => {
      expect(readForumItemSignals({ status, jobs: [], enabledAgents }).signa?.state).toBe(expected)
    }
  )

  it('counts today’s dispatches for the arena tally, excluding older jobs', () => {
    const now = new Date(2026, 10, 11, 12).getTime()
    const today = { ...job('complete'), created_at: now }
    const yesterday = { ...job('complete'), created_at: now - 86400000 }
    const reading = readForumItemSignals({ status, jobs: [today, { ...today, task_id: '2' }, yesterday] }, undefined, undefined, now)['miliarium-aureum']
    expect(reading?.display).toBe('II')
    expect(reading?.title).toContain('2 tasks started from SPQR Desktop were dispatched today')
  })

  it('marks the seal only for running write jobs', () => {
    expect(readForumItemSignals({ status, jobs: [{ ...job('running'), access: 'write' }] }).signaculum?.state).toBe('sealed')
    expect(readForumItemSignals({ status, jobs: [{ ...job('queued'), access: 'write' }] }).signaculum?.state).toBe('bare')
  })

  it.each([[0, 'empty'], [1, 'some'], [19, 'some'], [20, 'full']] as const)('maps Library note counts: %i', (count, state) => {
    expect(readForumItemSignals({ status, jobs: [] }, count).capsae?.state).toBe(state)
  })

  it('maps Podium membership and session Forum messages', () => {
    const now = new Date(2026, 10, 11, 12).getTime()
    expect(readForumItemSignals({ status, jobs: [], councilMembers: 0 }, 0, [], now).urna?.state).toBe('empty')
    expect(readForumItemSignals({ status, jobs: [], councilMembers: 3 }, 0, [], now).urna?.state).toBe('filled')
    // No day filter: the count is what this session saw, whatever the date.
    expect(readForumItemSignals({ status, jobs: [] }, 0, [now, now - 86400000], now)['acta-diurna']?.title).toContain('2 Forum messages')
  })
})

describe('live job refresh selection', () => {
  it('refreshes queued jobs as well as running ones, oldest first', () => {
    const now = Date.now()
    const jobs = [
      { ...job('queued'), task_id: 'queued-new', created_at: now - 1000 },
      { ...job('queued'), task_id: 'queued-old', created_at: now - 5000 },
      { ...job('running'), task_id: 'running-old', created_at: now - 9000 },
      { ...job('succeeded'), task_id: 'done', created_at: now - 9000 }
    ]

    expect(jobsToRefresh(jobs).map(item => item.task_id)).toEqual(['running-old', 'queued-old', 'queued-new'])
  })

  it('bounds the refresh so one poll cannot hammer the daemon', () => {
    const jobs = Array.from({ length: 10 }, (_, index) => ({ ...job('queued'), task_id: `q${index}`, created_at: index }))
    expect(jobsToRefresh(jobs, 2)).toHaveLength(2)
  })

  it('refreshes nothing when every job is terminal', () => {
    expect(jobsToRefresh([job('succeeded'), job('failed')])).toEqual([])
  })
})
