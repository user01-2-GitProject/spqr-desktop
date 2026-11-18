import './workflow.css'

import { useStore } from '@nanostores/react'
import { useEffect, useMemo, useState } from 'react'

import type { BridgeApi } from '../bridge/types'
import { BRIDGE_BOTS_EVENT, loadBridgeBots, type BridgeBot } from '../bridge/bots'
import { roman } from '../bridge/roman'
import {
  addWorkflowPosition,
  assignWorkflowOccupant,
  createWorkflowVineId,
  replaceWorkflowVine,
  removeWorkflowPosition,
  type WorkflowOccupant,
  unplugWorkflowVine
} from './layout'
import { useWorkflowDiscovery } from './discovery'
import { $workflowDelegations, delegationTree, DELEGATOR_ID, type DelegationNode } from './delegation'
import { DelegationPanel } from './DelegationPanel'
import { bridgeErrorText, delegateThroughBridge } from './runtime'
import { $workflowLayout, updateWorkflowLayout } from './store'
import { EMPEROR_EVENT, loadEmperor } from '../bridge/emperors'
import { useSpqrRoster } from '../bridge/roster'

const keyOf = (occupant: WorkflowOccupant) => occupant.botId ? `bot\0${occupant.botId}` : `agent\0${occupant.slot}\0${occupant.agentId}`
const roleOf = (positionId: string) => positionId === 'delegator' ? 'Legatus' : 'Adiutor'
const parseKey = (value: string): WorkflowOccupant | null => {
  const [kind, first, second] = value.split('\0')

  if (kind === 'bot' && first) {
    const bot = loadBridgeBots().find(item => item.id === first)
    return bot ? { slot: bot.slot, agentId: bot.agentId, botId: bot.id } : null
  }
  return kind === 'agent' && first && second ? { slot: first, agentId: second } : null
}

export function WorkflowPane({ api = window.spqrDesktop?.bridge }: { api?: BridgeApi } = {}) {
  const layout = useStore($workflowLayout)
  const discovery = useWorkflowDiscovery(api)
  const available = discovery.data?.occupants ?? []
  const [bots, setBots] = useState<BridgeBot[]>(loadBridgeBots)
  const roster = useSpqrRoster(api)
  const delegations = useStore($workflowDelegations)
  const [task, setTask] = useState('')
  const [giving, setGiving] = useState(false)
  const [giveError, setGiveError] = useState('')
  const [emperor, setEmperor] = useState(loadEmperor)

  useEffect(() => {
    const refresh = () => setEmperor(loadEmperor())
    window.addEventListener(EMPEROR_EVENT, refresh)
    return () => window.removeEventListener(EMPEROR_EVENT, refresh)
  }, [])

  useEffect(() => {
    const refresh = (event?: Event) => setBots((event as CustomEvent<BridgeBot[]> | undefined)?.detail ?? loadBridgeBots())
    window.addEventListener(BRIDGE_BOTS_EVENT, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(BRIDGE_BOTS_EVENT, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])

  const incoming = useMemo(() => {
    const byTarget = new Map<string, { id: string; source: string }>()
    Object.values(layout.vines).forEach(vine => byTarget.set(vine.toPositionId, { id: vine.id, source: vine.fromPositionId }))

    return byTarget
  }, [layout.vines])

  const assign = (positionId: string, value: string) => updateWorkflowLayout(current => assignWorkflowOccupant(current, positionId, parseKey(value)))
  const connect = (target: string, source: string) => updateWorkflowLayout(current => {
    const existing = Object.values(current.vines).find(vine => vine.toPositionId === target)

    if (!source) {return existing ? unplugWorkflowVine(current, existing.id) : current}

    return replaceWorkflowVine(current, existing?.id ?? createWorkflowVineId(), source, target)
  })
  const workspace = roster.status?.defaultWorkspace || (roster.status?.repo ? `${roster.status.repo}/workspaces` : '')
  const tree = delegationTree(layout, DELEGATOR_ID)
  const legatus = layout.positions[DELEGATOR_ID]?.occupant
  const legatusReady = Boolean(legatus && roster.agents.some(agent => agent.id === legatus.agentId && agent.enabled))
  const helpers = tree ? flatten(tree).slice(1) : []
  const give = async () => {
    if (!api || !task.trim() || !legatusReady || !workspace || giving) {return}
    setGiving(true)
    setGiveError('')
    const text = task
    setTask('')

    try {
      const finished = await delegateThroughBridge(DELEGATOR_ID, text, { api, layout, workspace, emperor, bots })

      if (finished.state === 'failed') {setGiveError(finished.error ?? 'The task failed.')}
    } catch (error) {
      setGiveError(bridgeErrorText(error))
      setTask(text)
    } finally {
      setGiving(false)
    }
  }

  return (
    <section aria-label="Workflow positions" className="spqr-workflow-pane" data-slot="spqr_workflow_pane">
      <header>
        <div><span>Workflow</span><strong>Positions &amp; grapevines</strong></div>
        <button
          aria-label="Add Adiutor"
          className="spqr-workflow-add"
          onClick={() => updateWorkflowLayout(addWorkflowPosition)}
          title="Add Adiutor"
          type="button"
        >+</button>
      </header>
      <p>Move tiles in Bridge. Agents and vines can be plugged, moved, or removed here.</p>
      <div className="spqr-workflow-positions">
        {layout.positionOrder.map((positionId, index) => {
          const position = layout.positions[positionId]!
          const current = position.occupant ? keyOf(position.occupant) : ''
          const known = position.occupant && !available.some(item => keyOf(item) === current) && !bots.some(bot => bot.id === position.occupant?.botId)
          const vine = incoming.get(positionId)
          const role = roleOf(positionId)
          const accessibleRole = positionId === 'delegator' ? role : `${role} ${roman(index + 1)}`

          return (
            <article data-position-id={positionId} key={positionId}>
              <div className="spqr-workflow-position-heading">
                <b>{index + 1}</b>
                <strong>{role}</strong>
                {positionId !== 'delegator' && (
                  <button
                    aria-label={`Remove ${accessibleRole}`}
                    className="spqr-workflow-remove"
                    onClick={() => updateWorkflowLayout(currentLayout => removeWorkflowPosition(currentLayout, positionId))}
                    title={`Remove ${accessibleRole}`}
                    type="button"
                  >×</button>
                )}
              </div>
              <label>
                Occupant
                <select aria-label={`${accessibleRole} occupant`} onChange={event => assign(positionId, event.target.value)} value={current}>
                  <option value="">Unassigned</option>
                  {known && <option value={current}>{position.occupant!.slot} · {position.occupant!.agentId} · offline</option>}
                  {available.map(item => <option key={keyOf(item)} value={keyOf(item)}>{item.slot} · {item.agentId}{item.enabled ? '' : ' · unavailable'}</option>)}
                  {bots.map(bot => <option key={bot.id} value={keyOf({ slot: bot.slot, agentId: bot.agentId, botId: bot.id })}>{bot.name} · {bot.slot}/{bot.agentId} · SPQR bot</option>)}
                </select>
              </label>
              <label>
                Grapevine from
                <select aria-label={`${accessibleRole} grapevine source`} onChange={event => connect(positionId, event.target.value)} value={vine?.source ?? ''}>
                  <option value="">No vine</option>
                  {layout.positionOrder.filter(id => id !== positionId).map(id => <option key={id} value={id}>
                    {id === 'delegator' ? roleOf(id) : `${roleOf(id)} ${roman(layout.positionOrder.indexOf(id) + 1)}`}
                  </option>)}
                </select>
              </label>
            </article>
          )
        })}
      </div>
      <form aria-label="Give the Legatus a task" className="spqr-workflow-give" onSubmit={event => {event.preventDefault(); void give()}}>
        <label htmlFor="spqr-workflow-task">Give the Legatus a task</label>
        <textarea
          id="spqr-workflow-task"
          onChange={event => setTask(event.target.value)}
          placeholder={legatus ? `Task for ${legatus.agentId}…` : 'Put an agent in the Legatus position first'}
          rows={2}
          value={task}
        />
        <p>
          {!legatus
            ? 'The Legatus position is empty.'
            : !legatusReady
              ? `${legatus.agentId} is not available in the Bridge right now.`
              : helpers.length
                ? `Goes first to ${helpers.map(node => `${node.label} (${node.occupant.agentId})`).join(', ')}; ${legatus.agentId} combines their reports.`
                : `${legatus.agentId} works on it alone (no grapevines from the Legatus).`}
        </p>
        <button disabled={!task.trim() || !legatusReady || !workspace || giving || !api} type="submit">{giving ? 'Working…' : 'Give task'}</button>
        {giveError && <p className="bridge-error" role="alert">{giveError}</p>}
      </form>
      {delegations.length > 0 && (
        <div aria-label="Recent delegations" className="spqr-workflow-runs">
          {delegations.slice(0, 3).map(delegation => (
            <div key={delegation.id}>
              <p className="spqr-workflow-run-task">{delegation.task}</p>
              <DelegationPanel delegation={delegation} />
            </div>
          ))}
        </div>
      )}
      {Object.keys(discovery.data?.slotErrors ?? {}).length > 0 && (
        <p className="spqr-workflow-created" role="status">Some providers are offline; healthy positions remain available.</p>
      )}
      {discovery.error && <p className="spqr-workflow-created" role="status">Bridge unavailable; saved positions remain intact.</p>}
    </section>
  )
}

function flatten(node: DelegationNode): DelegationNode[] {
  return [node, ...node.children.flatMap(flatten)]
}
