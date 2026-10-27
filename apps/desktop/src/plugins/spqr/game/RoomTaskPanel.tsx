import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useRef, useState } from 'react'

import {
  $forumActiveEntityId,
  $forumEntities,
  forumEntityId,
  forumRoomIdAt,
  selectForumEntity,
  setForumEntityTask,
  syncForumAgentJobs,
  syncForumAgentRoster
} from './entities'
import { $forumWorld } from './model/forum-store'
import { $forumCurrentRoom, $forumSelectedDestination, $forumTaskRoom } from './navigation'

type BridgeApi = NonNullable<Window['hermesDesktop']['spqrBridge']>
type BridgeAgent = Awaited<ReturnType<BridgeApi['agents']>>['agents'][number]
type BridgeStatus = Awaited<ReturnType<BridgeApi['status']>>
type BridgeTask = Awaited<ReturnType<BridgeApi['start']>>
type StoredJob = Awaited<ReturnType<BridgeApi['jobs']>>[number]

const POLL_MS = 4000

function errorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)

  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** Explicit bridge dispatch tied to the room currently selected in the game. */
export function RoomTaskPanel({ api = window.hermesDesktop?.spqrBridge }: { api?: BridgeApi } = {}) {
  const currentRoom = useStore($forumCurrentRoom)
  const entities = useStore($forumEntities)
  const activeEntityId = useStore($forumActiveEntityId)
  const fallbackDestination = useStore($forumSelectedDestination)
  const taskRoom = useStore($forumTaskRoom)
  const forumWorld = useStore($forumWorld)
  const activeEntity = entities.find(entity => entity.id === activeEntityId && entity.available)
  const activeEntitySlot = activeEntity?.slot
  const activeEntityAgentId = activeEntity?.agentId

  const roomId = activeEntity
    ? forumRoomIdAt(activeEntity.destination ?? activeEntity.position)
    : taskRoom ?? fallbackDestination ?? currentRoom

  const roomZoneId = roomId ? forumWorld.zoneIdByDesignId[roomId] : undefined
  const roomName = roomId ? forumWorld.presentationByZone[roomZoneId ?? '']?.name ?? roomId : 'Forum'
  const [status, setStatus] = useState<BridgeStatus | null>(null)
  const [slot, setSlot] = useState('')
  const [agents, setAgents] = useState<BridgeAgent[]>([])
  const [agentId, setAgentId] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [task, setTask] = useState('')
  const [job, setJob] = useState<StoredJob | null>(null)
  const [recentJobs, setRecentJobs] = useState<StoredJob[]>([])
  const [view, setView] = useState<BridgeTask | null>(null)
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState('')
  const selectedAgentId = useRef(agentId)
  const jobRequestRevision = useRef(0)
  selectedAgentId.current = agentId

  const refreshStatus = useCallback(() => {
    if (!api) {return}
    setError('')
    void Promise.all([api.status(), api.jobs()]).then(([next, nextJobs]) => {
      setStatus(next)
      setRecentJobs(nextJobs.sort((a, b) => b.created_at - a.created_at).slice(0, 5))
      syncForumAgentJobs(nextJobs)
      setWorkspace(current => current || next.defaultWorkspace || `${next.repo}/workspaces`)
      setSlot(current => next.slots.includes(current) ? current : next.slots[0] || '')
    }).catch(e => setError(errorMessage(e)))
  }, [api])

  useEffect(() => {
    refreshStatus()
  }, [refreshStatus])

  useEffect(() => {
    if (!activeEntitySlot || !activeEntityAgentId) {return}
    setSlot(activeEntitySlot)
    setAgentId(activeEntityAgentId)
  }, [activeEntityAgentId, activeEntitySlot])

  useEffect(() => {
    if (!api || !status?.daemonRunning || !status.scriptFound || !slot) {
      setAgents([])
      setAgentId('')

      return
    }

    let stopped = false
    setAgents([])
    void api.agents(slot).then(result => {
      if (stopped) {return}
      const next = result.agents ?? []
      setAgents(next)
      const preferredAgent = selectedAgentId.current

      const selected = next.some(agent => agent.id === preferredAgent && agent.enabled)
        ? preferredAgent
        : next.find(agent => agent.enabled)?.id ?? ''

      setAgentId(selected)

      if (selected) {selectForumEntity(forumEntityId({ slot, agentId: selected }))}
      setError('')
    }).catch(e => {
      if (!stopped) {
        setAgents([])
        setAgentId('')
        setError(errorMessage(e))
      }
    })

    return () => { stopped = true }
  }, [api, slot, status?.daemonRunning, status?.scriptFound])

  useEffect(() => {
    if (!status) {return}

    if (!api || !status.daemonRunning || !status.scriptFound || !status.slots.length) {
      syncForumAgentRoster([])

      return
    }

    let stopped = false
    void Promise.all(status.slots.map(async item => ({
      slot: item,
      agents: (await api.agents(item)).agents ?? []
    }))).then(rosters => {
      if (stopped) {return}
      syncForumAgentRoster(rosters.flatMap(roster => roster.agents
        .filter(agent => agent.enabled)
        .map(agent => ({ slot: roster.slot, agentId: agent.id }))))

      return api.jobs().then(syncForumAgentJobs)
    }).catch(e => {
      if (!stopped) {setError(errorMessage(e))}
    })

    return () => { stopped = true }
  }, [api, status])

  useEffect(() => {
    const jobSlot = job?.slot
    const taskId = job?.task_id
    const jobTerminal = job?.terminal

    if (!api || !jobSlot || !taskId || jobTerminal) {return}
    let stopped = false
    let busyPolling = false

    const poll = async () => {
      if (busyPolling) {return}
      busyPolling = true
      const revision = ++jobRequestRevision.current

      try {
        const next = await api.get({ slot: jobSlot, task_id: taskId })

        if (!stopped && revision === jobRequestRevision.current) {
          setView(next)

          setJob(current => current?.slot === jobSlot && current.task_id === next.task_id
            ? { ...current, state: next.state, terminal: next.terminal }
            : current)
          setRecentJobs(current => current.map(item => item.slot === jobSlot && item.task_id === next.task_id
            ? { ...item, state: next.state, terminal: next.terminal }
            : item))
          setForumEntityTask(forumEntityId({ slot: jobSlot, agentId: next.agent_id }), next.task_id, next.state)
        }
      } catch (e) {
        if (!stopped) {setError(errorMessage(e))}
      } finally {
        busyPolling = false
      }
    }

    const timer = window.setInterval(() => void poll(), POLL_MS)
    void poll()

    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [api, job?.slot, job?.task_id, job?.terminal])

  const submit = async () => {
    if (!api || !slot || !agentId || !workspace.trim() || !task.trim()) {return}
    setBusy(true)
    setError('')
    setView(null)

    try {
      const started = await api.start({
        slot,
        agent_id: agentId,
        task: task.trim(),
        workspace: workspace.trim(),
        context: `SPQR game unit: ${slot}/${agentId}; location: ${roomName}`,
        access: 'read_only'
      })

      const startedJob = {
        slot,
        task_id: started.task_id,
        agent_id: agentId,
        task: task.trim(),
        workspace: workspace.trim(),
        access: 'read_only',
        created_at: Date.now(),
        state: started.state,
        terminal: started.terminal
      }

      setJob(startedJob)
      setRecentJobs(current => [startedJob, ...current.filter(item => item.slot !== slot || item.task_id !== started.task_id)].slice(0, 5))
      setView(started)
      selectForumEntity(forumEntityId({ slot, agentId }))
      setForumEntityTask(forumEntityId({ slot, agentId }), started.task_id, started.state)
      setTask('')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const availableAgents = agents.filter(agent => agent.enabled)
  const ready = Boolean(status?.daemonRunning && status.scriptFound)

  const selectJob = async (selected: StoredJob) => {
    if (!api) {return}
    selectForumEntity(forumEntityId({ slot: selected.slot, agentId: selected.agent_id }))
    setSlot(selected.slot)
    setAgentId(selected.agent_id)
    setJob(selected)
    setView(null)
    setError('')

    try {
      setView(await api.get({ slot: selected.slot, task_id: selected.task_id }))
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const cancelCurrentJob = async () => {
    if (!api || !job || job.terminal || busy || cancelling) {return}
    setCancelling(true)
    jobRequestRevision.current++
    setError('')

    try {
      const next = await api.cancel({ slot: job.slot, task_id: job.task_id })
      setView(next)
      setJob(current => current?.slot === job.slot && current.task_id === next.task_id
        ? { ...current, state: next.state, terminal: next.terminal }
        : current)
      setRecentJobs(current => current.map(item => item.slot === job.slot && item.task_id === next.task_id
        ? { ...item, state: next.state, terminal: next.terminal }
        : item))
      setForumEntityTask(forumEntityId({ slot: job.slot, agentId: next.agent_id }), next.task_id, next.state)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setCancelling(false)
    }
  }

  return (
    <section aria-label="Room task dock" className="spqr-room-task">
      <header className="spqr-room-task-heading">
        <div>
          <span>ROOM TASK</span>
          <strong>{roomName}</strong>
        </div>
        <span aria-live="polite" className="spqr-room-task-state">
          {!api ? 'Bridge unavailable' : !status ? 'Checking bridge…' : !ready ? 'Bridge offline' : job ? view?.state ?? job.state : 'Ready'}
        </span>
      </header>
      <div className="spqr-room-task-controls">
        <label>
          <span>Slot</span>
          <select aria-label="Slot" disabled={!ready || !status?.slots.length} onChange={event => setSlot(event.target.value)} value={slot}>
            {(status?.slots ?? []).map(item => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <label>
          <span>Agent</span>
          <select aria-label="Agent" disabled={!ready || !availableAgents.length} onChange={event => {
            setAgentId(event.target.value)
            selectForumEntity(forumEntityId({ slot, agentId: event.target.value }))
          }} value={agentId}>
            {availableAgents.length
              ? availableAgents.map(agent => <option key={agent.id} value={agent.id}>{slot} · {agent.id}</option>)
              : <option value="">No enabled agents</option>}
          </select>
        </label>
        <label className="spqr-room-task-workspace">
          <span>Workspace directory</span>
          <input
            aria-label="Workspace directory"
            autoComplete="off"
            onChange={event => setWorkspace(event.target.value)}
            spellCheck={false}
            value={workspace}
          />
          <small>The Bridge only accepts existing directories inside its configured allowed roots.</small>
        </label>
        <label className="spqr-room-task-prompt">
          <span>Task for this room</span>
          <textarea
            aria-label="Task for this room"
            onChange={event => setTask(event.target.value)}
            placeholder="Describe the work you want the agent to do…"
            rows={2}
            value={task}
          />
        </label>
        <button disabled={!ready || !agentId || !workspace.trim() || !task.trim() || busy || cancelling} onClick={() => void submit()} type="button">
          {busy ? 'Starting…' : 'Send read-only task'}
        </button>
        {job && !job.terminal && <button disabled={busy || cancelling} onClick={() => void cancelCurrentJob()} type="button">{cancelling ? 'Cancelling…' : 'Cancel task'}</button>}
        <button className="spqr-room-task-refresh" onClick={refreshStatus} type="button">Refresh</button>
      </div>
      <section aria-label="Workflow stream" className="spqr-room-task-workflow">
        <strong>Workflow stream</strong>
        {!recentJobs.length && <span className="spqr-room-task-muted">No agent tasks yet.</span>}
        <ul>
          {recentJobs.map(item => (
            <li key={`${item.slot}:${item.task_id}`}>
              <button aria-current={job?.slot === item.slot && job.task_id === item.task_id ? 'true' : undefined} onClick={() => void selectJob(item)} type="button">
                <span className={`spqr-room-task-job-state state-${item.state}`}>{item.state}</span>
                <span>{item.slot} → {item.agent_id}</span>
                <span className="spqr-room-task-job-text">{item.task}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {error && <p className="spqr-room-task-error" role="alert">{error}</p>}
      {view?.error && <p className="spqr-room-task-error" role="alert">{view.error}</p>}
      {view?.result_text && <pre aria-label="Agent result" className="spqr-room-task-result">{view.result_text}</pre>}
      <span className="sr-only">Read-only access. Agent writes are disabled here.</span>
    </section>
  )
}
