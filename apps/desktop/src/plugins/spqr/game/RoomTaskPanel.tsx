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
import { loadEmperor } from '../bridge/emperors'
import { $forumRoomTeams, forumRoomTeamIncludes, replaceForumRoomTeams } from './room-policy'

type BridgeApi = NonNullable<Window['hermesDesktop']['spqrBridge']>
type BridgeAgent = Awaited<ReturnType<BridgeApi['agents']>>['agents'][number]
type BridgeStatus = Awaited<ReturnType<BridgeApi['status']>>
type BridgeTask = Awaited<ReturnType<BridgeApi['start']>>
type StoredJob = Awaited<ReturnType<BridgeApi['jobs']>>[number]

const POLL_MS = 4000
const EMPTY_ROOM_TEAM: [] = []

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
  const roomTeams = useStore($forumRoomTeams)
  const activeEntity = entities.find(entity => entity.id === activeEntityId && entity.available)
  const activeEntitySlot = activeEntity?.slot
  const activeEntityAgentId = activeEntity?.agentId

  const roomId = activeEntity
    ? forumRoomIdAt(activeEntity.destination ?? activeEntity.position)
    : taskRoom ?? fallbackDestination ?? currentRoom

  const roomZoneId = roomId ? forumWorld.zoneIdByDesignId[roomId] : undefined
  const roomName = roomId ? forumWorld.presentationByZone[roomZoneId ?? '']?.name ?? roomId : 'Forum'
  const roomTeam = roomId ? roomTeams[roomId] ?? EMPTY_ROOM_TEAM : EMPTY_ROOM_TEAM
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
    if (!api) {return}
    let stopped = false
    void api.forumRoomTeams().then(saved => {
      if (stopped) {return}
      const local = $forumRoomTeams.get()
      const hasSaved = Object.values(saved).some(members => members.length)
      const hasLegacy = Object.values(local).some(members => members.length)

      if (!hasSaved && hasLegacy) {
        void Promise.all(Object.entries(local).flatMap(([id, members]) => members.map(member =>
          api.setForumRoomTeamMember(id, member, true)
        ))).then(() => api.forumRoomTeams()).then(replaceForumRoomTeams).catch(e => setError(errorMessage(e)))
      } else {
        replaceForumRoomTeams(saved)
      }
    }).catch(e => setError(errorMessage(e)))

    return () => { stopped = true }
  }, [api])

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

      const teamAgents = next.filter(agent => agent.enabled && forumRoomTeamIncludes(roomId, { slot, agentId: agent.id }))
      const selected = teamAgents.some(agent => agent.id === preferredAgent)
        ? preferredAgent
        : teamAgents[0]?.id ?? ''

      setAgentId(selected)
      setError('')
    }).catch(e => {
      if (!stopped) {
        setAgents([])
        setAgentId('')
        setError(errorMessage(e))
      }
    })

    return () => { stopped = true }
  }, [api, roomId, roomTeam, slot, status?.daemonRunning, status?.scriptFound])

  useEffect(() => {
    if (!status) {return}

    if (!api || !status.daemonRunning || !status.scriptFound || !status.slots.length) {
      syncForumAgentRoster([])

      return
    }

    let stopped = false
    void Promise.allSettled(status.slots.map(async item => ({
      slot: item,
      agents: (await api.agents(item)).agents ?? []
    }))).then(async results => {
      if (stopped) {return}
      const rosters = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
      syncForumAgentRoster(rosters.flatMap(roster => roster.agents
        .filter(agent => agent.enabled)
        .map(agent => ({ slot: roster.slot, agentId: agent.id }))))

      const failedSlots = results.flatMap((result, index) => result.status === 'rejected' ? [status.slots[index]] : [])
      if (failedSlots.length) {
        setError(`Could not load agents from ${failedSlots.join(', ')}.`)
      }
      try {
        const jobs = await api.jobs()
        if (!stopped) syncForumAgentJobs(jobs)
      } catch (e) {
        if (!stopped) setError(errorMessage(e))
      }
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
    if (!api || !roomId || !slot || !agentId || !forumRoomTeamIncludes(roomId, { slot, agentId }) || !workspace.trim() || !task.trim()) {return}
    setBusy(true)
    setError('')
    setView(null)

    try {
      const started = await api.startForumTask({
        room_id: roomId,
        slot,
        agent_id: agentId,
        task: task.trim(),
        workspace: workspace.trim(),
        context: [`SPQR game unit: ${slot}/${agentId}; location: ${roomName}`, loadEmperor().voice].join('\n\n'),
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
        terminal: started.terminal,
        forum_room_id: roomId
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

  const availableAgents = agents.filter(agent => agent.enabled && forumRoomTeamIncludes(roomId, { slot, agentId: agent.id }))
  const teamEntities = entities.filter(entity => entity.available).sort((a, b) => a.slot.localeCompare(b.slot) || a.agentId.localeCompare(b.agentId))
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
          }} value={agentId}>
            {availableAgents.length
              ? availableAgents.map(agent => <option key={agent.id} value={agent.id}>{slot} · {agent.id}</option>)
              : <option value="">No room team members in this slot</option>}
          </select>
        </label>
        <fieldset className="spqr-room-task-team">
          <legend>Room team · read-only ceiling</legend>
          {!roomId && <span className="spqr-room-task-muted">Choose a room before assigning its team.</span>}
          {roomId && !teamEntities.length && <span className="spqr-room-task-muted">No enabled Forum units are available to assign.</span>}
          {teamEntities.map(entity => {
            const allowed = roomTeam.some(member => member.slot === entity.slot && member.agentId === entity.agentId)

            return <label key={entity.id}>
              <input
                aria-label={`${allowed ? 'Remove from' : 'Add to'} ${roomName} team: ${entity.slot} · ${entity.agentId}`}
                checked={allowed}
                onChange={event => {
                  if (!roomId) {return}
                  void api?.setForumRoomTeamMember(roomId, entity, event.target.checked).then(replaceForumRoomTeams).catch(e => setError(errorMessage(e)))
                  if (event.target.checked) {
                    setSlot(entity.slot)
                    setAgentId(entity.agentId)
                  } else if (slot === entity.slot && agentId === entity.agentId) {
                    setAgentId('')
                  }
                }}
                type="checkbox"
              />
              <span>{entity.slot} · {entity.agentId}</span>
            </label>
          })}
        </fieldset>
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
        <button disabled={!ready || !roomId || !agentId || !forumRoomTeamIncludes(roomId, { slot, agentId }) || !workspace.trim() || !task.trim() || busy || cancelling} onClick={() => void submit()} type="button">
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
