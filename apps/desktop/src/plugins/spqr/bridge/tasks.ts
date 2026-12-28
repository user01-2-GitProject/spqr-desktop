import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { useCallback, useEffect } from 'react'

import { syncForumAgentJobs } from '../game/entities'

import { bridgeErrorText, loadSpqrRoster } from './roster'
import type { BridgeApi, BridgeTask, ForumTaskInput, StartInput, StoredJob } from './types'

const POLL_MS = 4000

export interface SpqrTasks {
  details: Record<string, BridgeTask>
  error: string
  jobs: StoredJob[]
  /** Why `jobs` may be out of date; empty once the list and its running jobs are read again. */
  listError: string
  loading: boolean
  slot: string
}

export interface StartedSpqrTask {
  job: StoredJob
  view: BridgeTask
}

const emptyTasks = (slot = ''): SpqrTasks => ({ details: {}, error: '', jobs: [], listError: '', loading: false, slot })

export const $spqrTasks = atom<SpqrTasks>(emptyTasks())

let activeApi: BridgeApi | undefined
let activeSlot = ''
let generation = 0
let listFailure = ''
let loaded = false
let pending: Promise<SpqrTasks> | undefined
let pollFailure = ''
let pollTimer: ReturnType<typeof setTimeout> | undefined
let polling = false

/** The Bridge lists these without their task text or access, so neither may be claimed. */
export function startedOutsideDesktop(job: Pick<StoredJob, 'access'>): boolean {
  return job.access === 'unknown'
}

export const OUTSIDE_JOB_LABEL = 'Started outside SPQR Desktop · access unknown'

export function spqrTaskKey(slot: string, taskId: string): string {
  return `${slot}\0${taskId}`
}

function stopTimer() {
  if (pollTimer) {clearTimeout(pollTimer)}
  pollTimer = undefined
}

function activate(api: BridgeApi, slot: string) {
  if (activeApi === api && activeSlot === slot) {return}
  activeApi = api
  activeSlot = slot
  generation++
  listFailure = ''
  loaded = false
  pending = undefined
  pollFailure = ''
  polling = false
  stopTimer()
  $spqrTasks.set(emptyTasks(slot))
  syncForumAgentJobs([])
}

function publish(value: SpqrTasks) {
  $spqrTasks.set({ ...value, listError: listFailure || (value.jobs.some(job => !job.terminal) ? pollFailure : '') })
  syncForumAgentJobs(value.jobs, job => spqrTaskRoom({ slot: job.slot, task_id: job.task_id, forum_room_id: job.forum_room_id }))
}

function schedulePoll() {
  stopTimer()
  if (!$spqrTasks.get().jobs.some(job => !job.terminal) || !activeApi || !activeSlot) {return}
  pollTimer = setTimeout(() => void poll(), POLL_MS)
}

function mergeView(slot: string, view: BridgeTask) {
  const current = $spqrTasks.get()
  if (current.slot !== slot) {return}
  const key = spqrTaskKey(slot, view.task_id)
  const previous = current.details[key]

  // A late running response may not overwrite a terminal cancellation/result.
  if (previous?.terminal && !view.terminal) {return}
  const jobs = current.jobs.map(job => job.slot === slot && job.task_id === view.task_id
    ? { ...job, state: view.state, terminal: view.terminal }
    : job)
  publish({ ...current, details: { ...current.details, [key]: view }, error: '', jobs })
}

async function poll() {
  if (polling || !activeApi || !activeSlot) {return}
  polling = true
  const api = activeApi
  const slot = activeSlot
  const revision = generation
  const live = $spqrTasks.get().jobs.filter(job => job.slot === slot && !job.terminal)

  try {
    let failure = ''

    const views = await Promise.all(live.map(job => api.get({ slot, task_id: job.task_id }).catch(error => {
      failure = `SPQR could not check a running job. The jobs shown may be out of date. (${bridgeErrorText(error)})`

      return null
    })))

    if (revision === generation) {
      pollFailure = failure
      publish($spqrTasks.get())
      views.forEach(view => {if (view) {mergeView(slot, view)}})
    }
  } finally {
    if (revision === generation) {
      polling = false
      schedulePoll()
    }
  }
}

export function loadSpqrTasks(api?: BridgeApi, slot = '', force = false): Promise<SpqrTasks> {
  if (!api || !slot) {return Promise.resolve($spqrTasks.get())}
  activate(api, slot)
  if (pending) {return pending}
  if (loaded && !force) {return Promise.resolve($spqrTasks.get())}
  const revision = generation
  const known = new Set($spqrTasks.get().jobs.map(job => job.task_id))
  $spqrTasks.set({ ...$spqrTasks.get(), error: '', loading: true })
  pending = api.jobs().then(async jobs => {
    const unread = Boolean((await api.unreadJobSlots?.())?.includes(slot))

    if (revision !== generation) {return $spqrTasks.get()}
    const current = $spqrTasks.get()
    const listed = new Set(jobs.map(job => job.task_id))
    const unlisted = current.jobs.filter(job => (unread || !known.has(job.task_id)) && !listed.has(job.task_id))
    listFailure = unread ? 'SPQR could not read the job list from Rubicon. The jobs shown may be out of date.' : ''
    const value = {
      ...current,
      jobs: [...unlisted, ...jobs.filter(job => job.slot === slot)].sort((a, b) => b.created_at - a.created_at),
      loading: false,
      slot
    }
    publish(value)
    loaded = true
    schedulePoll()

    return $spqrTasks.get()
  }).catch(error => {
    if (revision === generation) {
      listFailure = `SPQR could not read the job list. The jobs shown may be out of date. (${bridgeErrorText(error)})`
      publish({ ...$spqrTasks.get(), loading: false })
    }

    return $spqrTasks.get()
  }).finally(() => {
    if (revision === generation) {pending = undefined}
  })

  return pending
}

// The Colosseum room each task belongs to. Room tasks also carry it on the
// stored job; Bridge tasks (actions, delegation) only have it here, because
// the main-process job list keeps forum rooms only. Bounded and best-effort.
const TASK_ROOMS_KEY = 'spqr.task-rooms.v1'
const MAX_TASK_ROOMS = 200

function readTaskRooms(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(TASK_ROOMS_KEY) || '{}')

    return value && typeof value === 'object' ? value as Record<string, string> : {}
  } catch {
    return {}
  }
}

function rememberTaskRoom(slot: string, taskId: string, roomId: string) {
  try {
    const rooms = Object.entries({ ...readTaskRooms(), [spqrTaskKey(slot, taskId)]: roomId }).slice(-MAX_TASK_ROOMS)
    localStorage.setItem(TASK_ROOMS_KEY, JSON.stringify(Object.fromEntries(rooms)))
  } catch {
    // Storage is best-effort; a unit without a room works in the Harena.
  }
}

/** The room a task was given in, if any. */
export function spqrTaskRoom(job: Pick<StoredJob, 'slot' | 'task_id' | 'forum_room_id'>): string | null {
  return job.forum_room_id ?? readTaskRooms()[spqrTaskKey(job.slot, job.task_id)] ?? null
}

function remember(input: StartInput, view: BridgeTask, startedIn: number, forumRoomId?: string, roomId?: string): StartedSpqrTask {
  if (forumRoomId ?? roomId) {rememberTaskRoom(input.slot, view.task_id, (forumRoomId ?? roomId)!)}
  const current = $spqrTasks.get()
  const job: StoredJob = {
    slot: input.slot,
    task_id: view.task_id,
    agent_id: input.agent_id,
    task: input.task,
    workspace: input.workspace,
    access: input.access ?? 'read_only',
    created_at: Date.now(),
    state: view.state,
    terminal: view.terminal,
    ...(forumRoomId ? { forum_room_id: forumRoomId } : {})
  }

  // The slot changed while the Bridge was starting this task: it belongs to the old
  // slot's list, which the shared poller no longer follows. The caller still gets it.
  if (startedIn !== generation || current.slot !== input.slot) {return { job, view }}

  const jobs = [job, ...current.jobs.filter(item => item.slot !== job.slot || item.task_id !== job.task_id)]
  publish({
    ...current,
    details: { ...current.details, [spqrTaskKey(job.slot, job.task_id)]: view },
    error: '',
    jobs
  })
  schedulePoll()

  return { job, view }
}

async function selectedSlot(api: BridgeApi): Promise<string> {
  const roster = await loadSpqrRoster(api)
  if (!roster.slot) {throw new Error('SPQR slot is not configured')}
  activate(api, roster.slot)

  return roster.slot
}

/** @param roomId the Colosseum room this kind of work happens in (see game/duty.ts). */
export async function startSpqrTask(api: BridgeApi, input: Omit<StartInput, 'slot'>, roomId?: string): Promise<StartedSpqrTask> {
  const slot = await selectedSlot(api)
  const request = { ...input, slot }
  const startedIn = generation

  try {
    return remember(request, await api.start(request), startedIn, undefined, roomId)
  } catch (error) {
    if (startedIn === generation) {$spqrTasks.set({ ...$spqrTasks.get(), error: bridgeErrorText(error) })}
    throw error
  }
}

export async function startSpqrForumTask(api: BridgeApi, input: Omit<ForumTaskInput, 'slot'>): Promise<StartedSpqrTask> {
  const slot = await selectedSlot(api)
  const request = { ...input, slot }
  const startedIn = generation

  try {
    return remember(request, await api.startForumTask(request), startedIn, input.room_id)
  } catch (error) {
    if (startedIn === generation) {$spqrTasks.set({ ...$spqrTasks.get(), error: bridgeErrorText(error) })}
    throw error
  }
}

export async function loadSpqrTask(api: BridgeApi, job: StoredJob): Promise<BridgeTask> {
  const view = await api.get({ slot: job.slot, task_id: job.task_id })
  mergeView(job.slot, view)

  return view
}

export async function cancelSpqrTask(api: BridgeApi, job: StoredJob): Promise<BridgeTask> {
  const view = await api.cancel({ slot: job.slot, task_id: job.task_id })
  mergeView(job.slot, view)

  return view
}

export function useSpqrTasks(api?: BridgeApi, slot = '') {
  const tasks = useStore($spqrTasks)
  const refetch = useCallback((force = false) => loadSpqrTasks(api, slot, force), [api, slot])

  useEffect(() => {void refetch()}, [refetch])

  return { ...tasks, refetch }
}
