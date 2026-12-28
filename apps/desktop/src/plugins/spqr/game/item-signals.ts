import { roman } from '../bridge/roman'
import type { BridgeStatus, BridgeTask, StoredJob } from '../bridge/types'

/**
 * The Bridge values each fixture is allowed to report.
 *
 * Every source is optional on purpose: a read that failed leaves its field
 * undefined, so only the fixtures that depend on it read `unknown`. A fixture
 * may never fall back to idle, lit, dry or zero because a source was missing.
 */
export type ForumItemSignalSnapshot = {
  status?: BridgeStatus
  jobs?: StoredJob[]
  oldestRunning?: BridgeTask
  maxTimeoutSeconds?: number
  enabledAgents?: number
  rostra?: { emperorName: string; brainSlot: string } | null
  councilMembers?: number
} | null

export type ForumItemReading = { state: string; title: string; display?: string }
export type ForumItemReadings = Record<string, ForumItemReading>

/** How many live tasks one poll refreshes; bounded so the daemon is not hammered. */
export const LIVE_JOB_REFRESH_LIMIT = 3

/**
 * The live jobs worth re-reading from the daemon: running jobs first (the
 * clepsydra needs the oldest one) and then the oldest queued ones, which a
 * daemon restart can leave stuck at `queued` in this desktop's local job cache.
 */
export function jobsToRefresh(jobs: StoredJob[], limit = LIVE_JOB_REFRESH_LIMIT): StoredJob[] {
  const live = jobs
    .filter(job => job.state === 'queued' || job.state === 'running')
    .sort((a, b) => a.created_at - b.created_at)

  return [...live.filter(job => job.state === 'running'), ...live.filter(job => job.state === 'queued')].slice(0, limit)
}

/**
 * Seconds the task has been running.
 *
 * The bridge reports `started_at` as Unix seconds and only fills
 * `duration_seconds` once the job has finished, so a running job's elapsed time
 * has to come from the clock. `now` is milliseconds, as `Date.now()` returns.
 */
function elapsedSeconds(task: BridgeTask | undefined, now: number): number | null {
  const startedAt = task?.started_at

  if (typeof startedAt === 'number' && Number.isFinite(startedAt)) {
    return Math.max(0, now / 1000 - startedAt)
  }

  const duration = task?.duration_seconds

  return typeof duration === 'number' && Number.isFinite(duration) ? Math.max(0, duration) : null
}

/** Maps only confirmed Bridge values; a missing source remains visibly unknown. */
export function readForumItemSignals(snapshot: ForumItemSignalSnapshot, memoryNotes?: number, chatTimes?: number[], now = Date.now()): ForumItemReadings {
  const today = new Date(now).toDateString()
  // Forum chat keeps no history across sessions, so this is the number of
  // messages this session has seen, not "today's" messages.
  const chatCount = chatTimes?.length
  const noteState = memoryNotes === undefined ? 'unknown' : memoryNotes === 0 ? 'empty' : memoryNotes >= 20 ? 'full' : 'some'
  // Before the first Bridge poll there is no confirmed session to count chat
  // against, so the gazette stays unknown like every other fixture.
  const gazetteState = snapshot === null ? 'unknown' : chatCount === undefined ? 'unknown' : chatCount === 0 ? 'blank' : 'posted'

  const status = snapshot?.status
  const jobs = snapshot?.jobs?.filter(job => job.access !== 'unknown')
  const activeJobs = jobs?.filter(job => job.state === 'queued' || job.state === 'running')
  const count = activeJobs?.length

  const hearth = status === undefined ? 'unknown' : status.daemonRunning && status.scriptFound ? 'lit' : 'cold'

  const oldest = activeJobs?.filter(job => job.state === 'running').sort((a, b) => a.created_at - b.created_at)[0]
  // The detail must belong to the job the album calls oldest; a view left over
  // from a previous poll would otherwise put the wrong task on the clock.
  const detail = oldest && snapshot?.oldestRunning?.task_id === oldest.task_id ? snapshot.oldestRunning : undefined
  const duration = elapsedSeconds(detail, now)
  const timeout = detail?.timeout_seconds ?? snapshot?.maxTimeoutSeconds
  const ratio = duration !== null && timeout && timeout > 0 ? duration / timeout : null
  const clockState = jobs === undefined ? 'unknown' : !oldest ? 'dry' : ratio === null ? 'unknown' : ratio < 0.25 ? 'full' : ratio < 0.5 ? 'draining-3' : ratio < 0.75 ? 'draining-2' : ratio < 1 ? 'draining-1' : 'empty'

  const rosterCount = snapshot?.enabledAgents
  const signaState = rosterCount === undefined ? 'unknown' : rosterCount === 0 ? 'zero' : rosterCount === 1 ? 'one' : rosterCount === 2 ? 'two' : rosterCount === 3 ? 'three' : rosterCount === 4 ? 'four' : rosterCount === 5 ? 'five' : 'many'
  const roster = snapshot?.rostra
  const dispatchesToday = jobs?.filter(job => new Date(job.created_at).toDateString() === today).length
  const writing = jobs?.some(job => job.state === 'running' && job.access === 'write')
  const councilCount = snapshot?.councilMembers

  return {
    'vesta-hearth': {
      state: hearth,
      title: status === undefined
        ? 'Rubicon status unavailable; the arena brazier state is unknown.'
        : hearth === 'lit'
          ? 'The arena brazier is lit: Rubicon and its script are available.'
          : 'The arena brazier is cold: Rubicon or its script is unavailable.'
    },
    album: {
      state: count === undefined ? 'unknown' : count === 0 ? 'zero' : count === 1 ? 'one' : count === 2 ? 'two' : 'many',
      title: count === undefined
        ? 'Tasks started from SPQR Desktop could not be read; the notice count is unknown.'
        : count === 0
          ? 'No tasks started from SPQR Desktop are queued or running on the dispatch board.'
          : `${count} ${count === 1 ? 'task' : 'tasks'} started from SPQR Desktop ${count === 1 ? 'is' : 'are'} queued or running on the dispatch board.`
    },
    clepsydra: {
      state: clockState,
      title: jobs === undefined
        ? 'Tasks started from SPQR Desktop could not be read; the water clock state is unknown.'
        : !oldest
          ? 'No task started from SPQR Desktop is running; the clepsydra is dry.'
          : ratio === null
            ? 'The oldest running task elapsed time or timeout is unavailable; clepsydra state unknown.'
            : `Oldest running task: ${Math.round(duration!)} of ${timeout} seconds; clepsydra ${clockState.replace('-', ' ')}.`
    },
    rostra: !roster ? { state: 'unknown', title: 'Selected emperor or Brain slot unavailable; the emperor’s seat is unknown.' } : roster.brainSlot
      ? { state: 'occupied', title: `${roster.emperorName} occupies the Pulvinar as selected emperor; Brain slot ${roster.brainSlot}.` }
      : { state: 'empty', title: `No Rubicon slot is selected; the emperor’s seat stands empty (${roster.emperorName} is selected).` },
    signa: { state: signaState, title: rosterCount === undefined ? 'Rubicon roster unavailable; standard count is unknown.' : `${rosterCount} enabled ${rosterCount === 1 ? 'agent' : 'agents'} in Rubicon roster.` },
    'miliarium-aureum': {
      state: dispatchesToday === undefined ? 'unknown' : 'stone',
      display: dispatchesToday === undefined ? '?' : roman(dispatchesToday),
      title: dispatchesToday === undefined
        ? 'Dispatch history unavailable; today’s count for tasks started from SPQR Desktop is unknown.'
        : `${dispatchesToday} ${dispatchesToday === 1 ? 'task' : 'tasks'} started from SPQR Desktop ${dispatchesToday === 1 ? 'was' : 'were'} dispatched today (numeral shown on the arena tally).`
    },
    signaculum: {
      state: writing === undefined ? 'unknown' : writing ? 'sealed' : 'bare',
      title: writing === undefined
        ? 'Access data for tasks started from SPQR Desktop is unavailable; seal state is unknown.'
        : writing
          ? 'A running task started from SPQR Desktop has write access; the seal is set.'
          : 'No running task started from SPQR Desktop has write access; the seal is bare.'
    },
    capsae: { state: noteState, title: memoryNotes === undefined ? 'Shared memory library unavailable; scroll-box count is unknown.' : `${memoryNotes} notes in the Library of Alexandria.` },
    urna: { state: councilCount === undefined ? 'unknown' : councilCount === 0 ? 'empty' : 'filled', title: councilCount === undefined ? 'Podium team roster unavailable; sortition urn state is unknown.' : `${councilCount} Podium ${councilCount === 1 ? 'team member' : 'team members'} represented in the urn.` },
    'acta-diurna': {
      state: gazetteState,
      title: snapshot === null || chatCount === undefined
        ? 'Forum chat history unavailable; the gazette is unknown.'
        : `${chatCount} Forum ${chatCount === 1 ? 'message' : 'messages'} since SPQR opened.`
    }
  }
}
