import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { buildEmperorTaskPrompt } from '../bridge/emperor-prompt'
import { loadEmperor } from '../bridge/emperors'
import { agentLabel, agentProblem, bridgeErrorText, jobRefusalText, useSpqrRoster } from '../bridge/roster'
import { cancelSpqrTask, loadSpqrTask, OUTSIDE_JOB_LABEL, spqrTaskKey, startedOutsideDesktop, startSpqrForumTask, useSpqrTasks } from '../bridge/tasks'
import { $workflowLayout } from '../workflow/store'

import {
  $forumActiveEntityId,
  $forumEntities,
  forumEntityId,
  forumRoomIdAt,
  selectForumEntity,
  syncForumAgentRoster
} from './entities'
import { $forumWorld } from './model/forum-store'
import { $forumCurrentRoom, $forumSelectedDestination, $forumTaskRoom } from './navigation'
import { $forumRoomTeams, forumRoomTeamIncludes, replaceForumRoomTeams } from './room-policy'

type BridgeApi = NonNullable<Window['spqrDesktop']>['bridge']
type StoredJob = Awaited<ReturnType<BridgeApi['jobs']>>[number]

const EMPTY_ROOM_TEAM: [] = []

/** Explicit bridge dispatch tied to the room currently selected in the game. */
export function RoomTaskPanel({ api = window.spqrDesktop?.bridge }: { api?: BridgeApi } = {}) {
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
  const roomName = roomId ? forumWorld.presentationByZone[roomZoneId ?? '']?.name ?? roomId : 'Colosseum'
  const roomTeam = roomId ? roomTeams[roomId] ?? EMPTY_ROOM_TEAM : EMPTY_ROOM_TEAM
  const roster = useSpqrRoster(api)
  const tasks = useSpqrTasks(api, roster.slot)
  const status = roster.status
  const slot = roster.slot
  const agents = roster.agents
  const [agentId, setAgentId] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [task, setTask] = useState('')
  const [job, setJob] = useState<StoredJob | null>(null)
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState('')
  const selectedAgentId = useRef(agentId)
  selectedAgentId.current = agentId
  const selectedJob = job ? tasks.jobs.find(item => item.slot === job.slot && item.task_id === job.task_id) ?? job : null
  const view = selectedJob ? tasks.details[spqrTaskKey(selectedJob.slot, selectedJob.task_id)] : undefined
  const recentJobs = tasks.jobs.slice(0, 5)

  const refreshStatus = useCallback((force = false) => {
    if (!api) {return}
    setError('')
    void Promise.all([roster.refetch(force), tasks.refetch(force)]).then(([nextRoster]) => {
      const next = nextRoster.status
      if (!next) {return}
      setWorkspace(current => current || next.defaultWorkspace || `${next.repo}/workspaces`)
    }).catch(e => setError(bridgeErrorText(e)))
  }, [api, roster.refetch, tasks.refetch])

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
        ))).then(() => api.forumRoomTeams()).then(replaceForumRoomTeams).catch(e => setError(bridgeErrorText(e)))
      } else {
        replaceForumRoomTeams(saved)
      }
    }).catch(e => setError(bridgeErrorText(e)))

    return () => { stopped = true }
  }, [api])

  useEffect(() => {
    if (!activeEntitySlot || !activeEntityAgentId) {return}
    if (activeEntitySlot === slot) {setAgentId(activeEntityAgentId)}
  }, [activeEntityAgentId, activeEntitySlot, slot])

  useEffect(() => {
    if (!status?.daemonRunning || !status.scriptFound || !slot) {
      setAgentId('')

      return
    }
    const preferredAgent = selectedAgentId.current
    const teamAgents = agents.filter(agent => agent.enabled && forumRoomTeamIncludes(roomId, { slot, agentId: agent.id }))
    setAgentId(teamAgents.some(agent => agent.id === preferredAgent) ? preferredAgent : teamAgents[0]?.id ?? '')
  }, [agents, roomId, roomTeam, slot, status?.daemonRunning, status?.scriptFound])

  useEffect(() => {
    if (!status) {return}
    if (!status.daemonRunning || !status.scriptFound || !slot) {
      syncForumAgentRoster([])

      return
    }
    syncForumAgentRoster(agents.filter(agent => agent.enabled).map(agent => ({ slot, agentId: agent.id })))
  }, [agents, slot, status?.daemonRunning, status?.scriptFound])

  const holdsImperator = (unit: { slot: string; agentId: string }) => {
    const imperator = $workflowLayout.get().positions.delegator?.occupant

    return Boolean(imperator && imperator.slot === unit.slot && imperator.agentId === unit.agentId)
  }

  const submit = async () => {
    if (!api || !roomId || !slot || !agentId || !forumRoomTeamIncludes(roomId, { slot, agentId }) || !workspace.trim() || !task.trim()) {return}
    setBusy(true)
    setError('')

    try {
      const started = await startSpqrForumTask(api, {
        room_id: roomId,
        agent_id: agentId,
        task: task.trim(),
        workspace: workspace.trim(),
        // The emperor speaks only through the Imperator; a persona on a worker's
        // task pulls it away from the instruction (puq answered as Augustus).
        context: [`SPQR game unit: ${slot}/${agentId}; location: ${roomName}`, holdsImperator({ slot, agentId }) ? buildEmperorTaskPrompt(loadEmperor()) : '']
          .filter(Boolean)
          .join('\n\n'),
        access: 'read_only'
      })
      setJob(started.job)
      selectForumEntity(forumEntityId({ slot, agentId }))
      setTask('')
    } catch (e) {
      setError(bridgeErrorText(e))
    } finally {
      setBusy(false)
    }
  }

  const availableAgents = agents.filter(agent => agent.enabled && forumRoomTeamIncludes(roomId, { slot, agentId: agent.id }))
  const idleTeam = agents.filter(agent => !agent.enabled && forumRoomTeamIncludes(roomId, { slot, agentId: agent.id }))
  const teamEntities = entities.filter(entity => entity.available).sort((a, b) => a.slot.localeCompare(b.slot) || a.agentId.localeCompare(b.agentId))
  const ready = Boolean(status?.daemonRunning && status.scriptFound)

  const selectJob = async (selected: StoredJob) => {
    if (!api) {return}
    selectForumEntity(forumEntityId({ slot: selected.slot, agentId: selected.agent_id }))
    setAgentId(selected.agent_id)
    setJob(selected)
    setError('')

    try {
      await loadSpqrTask(api, selected)
    } catch (e) {
      setError(bridgeErrorText(e))
    }
  }

  const cancelCurrentJob = async () => {
    if (!api || !selectedJob || selectedJob.terminal || busy || cancelling) {return}
    setCancelling(true)
    setError('')

    try {
      await cancelSpqrTask(api, selectedJob)
    } catch (e) {
      setError(bridgeErrorText(e))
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
          {!api ? 'Rubicon unavailable' : !status ? 'Checking Rubicon…' : !ready ? 'Rubicon offline' : selectedJob ? view?.state ?? selectedJob.state : 'Ready'}
        </span>
      </header>
      <div className="spqr-room-task-controls">
        <p className="spqr-room-task-muted">SPQR slot · {slot || 'not configured'}</p>
        <label>
          <span>Agent</span>
          <select aria-label="Agent" disabled={!ready || !availableAgents.length} onChange={event => {
            setAgentId(event.target.value)
          }} value={agentId}>
            {availableAgents.length
              ? availableAgents.map(agent => <option key={agent.id} value={agent.id}>{agentLabel(agent)}</option>)
              : <option value="">No room team members in this slot</option>}
          </select>
        </label>
        {idleTeam.map(agent => <p className="spqr-room-task-muted" key={agent.id} role="note">{agentProblem(agent)}</p>)}
        <fieldset className="spqr-room-task-team">
          <legend>Room team · read-only ceiling</legend>
          {!roomId && <span className="spqr-room-task-muted">Choose a room before assigning its team.</span>}
          {roomId && !teamEntities.length && <span className="spqr-room-task-muted">No enabled Colosseum units are available to assign.</span>}
          {teamEntities.map(entity => {
            const allowed = roomTeam.some(member => member.slot === entity.slot && member.agentId === entity.agentId)

            return <label key={entity.id}>
              <input
                aria-label={`${allowed ? 'Remove from' : 'Add to'} ${roomName} team: ${entity.slot} · ${entity.agentId}`}
                checked={allowed}
                onChange={event => {
                  if (!roomId) {return}
                  void api?.setForumRoomTeamMember(roomId, entity, event.target.checked).then(replaceForumRoomTeams).catch(e => setError(bridgeErrorText(e)))
                  if (event.target.checked) {
                    setAgentId(entity.agentId)
                  } else if (slot === entity.slot && agentId === entity.agentId) {
                    setAgentId('')
                  }
                }}
                type="checkbox"
              />
              <span>{agentLabel(agents.find(agent => agent.id === entity.agentId) ?? { id: entity.agentId })}</span>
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
          <small>Rubicon only accepts existing directories inside its configured allowed roots.</small>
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
        {selectedJob && !selectedJob.terminal && <button disabled={busy || cancelling} onClick={() => void cancelCurrentJob()} type="button">{cancelling ? 'Cancelling…' : 'Cancel task'}</button>}
        <button className="spqr-room-task-refresh" onClick={() => refreshStatus(true)} type="button">Refresh</button>
      </div>
      <section aria-label="Workflow stream" className="spqr-room-task-workflow">
        <strong>Workflow stream</strong>
        {!recentJobs.length && <span className="spqr-room-task-muted">No agent tasks yet.</span>}
        <ul>
          {recentJobs.map(item => (
            <li key={`${item.slot}:${item.task_id}`}>
              <button aria-current={selectedJob?.slot === item.slot && selectedJob.task_id === item.task_id ? 'true' : undefined} onClick={() => void selectJob(item)} type="button">
                <span className={`spqr-room-task-job-state state-${item.state}`}>{item.state}</span>
                <span>{item.slot} → {item.agent_id}</span>
                <span className="spqr-room-task-job-text">{startedOutsideDesktop(item) ? OUTSIDE_JOB_LABEL : item.task}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {(error || tasks.error || tasks.listError || roster.error) && <p className="spqr-room-task-error" role="alert">{error || tasks.error || tasks.listError || roster.error}</p>}
      {view?.error && <p className="spqr-room-task-error" role="alert">{jobRefusalText(view.error)}</p>}
      {view?.result_text && <pre aria-label="Agent result" className="spqr-room-task-result">{view.result_text}</pre>}
      <span className="sr-only">Read-only access. Agent writes are disabled here.</span>
    </section>
  )
}
