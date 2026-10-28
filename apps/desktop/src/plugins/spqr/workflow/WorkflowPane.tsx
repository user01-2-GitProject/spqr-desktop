import './workflow.css'

import { Button } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'
import { useMemo, useState } from 'react'

import type { RosterRow } from '../../hermes-bots/types'
import type { BridgeApi } from '../bridge/types'
import {
  assignWorkflowOccupant,
  plugWorkflowVine,
  type WorkflowOccupant,
  unplugWorkflowVine
} from './layout'
import { WorkflowBotCreator } from './WorkflowBotCreator'
import { useWorkflowDiscovery } from './discovery'
import { $workflowLayout, updateWorkflowLayout } from './store'

const keyOf = (occupant: WorkflowOccupant) => `${occupant.slot}\0${occupant.agentId}`
const parseKey = (value: string): WorkflowOccupant | null => {
  const [slot, agentId] = value.split('\0')

  return slot && agentId ? { slot, agentId } : null
}

export function WorkflowPane({ api = window.hermesDesktop?.spqrBridge }: { api?: BridgeApi } = {}) {
  const layout = useStore($workflowLayout)
  const [createOpen, setCreateOpen] = useState(false)
  const [created, setCreated] = useState('')
  const discovery = useWorkflowDiscovery(api)
  const available = discovery.data?.occupants ?? []

  const incoming = useMemo(() => {
    const byTarget = new Map<string, { id: string; source: string }>()
    Object.values(layout.vines).forEach(vine => byTarget.set(vine.toPositionId, { id: vine.id, source: vine.fromPositionId }))

    return byTarget
  }, [layout.vines])

  const assign = (positionId: string, value: string) => updateWorkflowLayout(current => assignWorkflowOccupant(current, positionId, parseKey(value)))
  const connect = (target: string, source: string) => updateWorkflowLayout(current => {
    const existing = Object.values(current.vines).find(vine => vine.toPositionId === target)

    if (!source) {return existing ? unplugWorkflowVine(current, existing.id) : current}

    return plugWorkflowVine(current, existing?.id ?? `vine-${target}`, source, target)
  })
  const handleCreated = (bot: RosterRow) => {
    setCreated(`${bot.title || bot.name} created; waiting for Bridge registration.`)
    void discovery.refetch()
  }

  return (
    <section aria-label="Workflow positions" className="spqr-workflow-pane" data-slot="spqr_workflow_pane">
      <header>
        <div><span>Workflow</span><strong>Positions &amp; grapevines</strong></div>
        <Button onClick={() => setCreateOpen(true)} size="sm" variant="outline">Create custom bot</Button>
      </header>
      <p>Positions stay fixed. Agents and vines can be plugged, moved, or removed independently.</p>
      <div className="spqr-workflow-positions">
        {layout.positionOrder.map((positionId, index) => {
          const position = layout.positions[positionId]!
          const current = position.occupant ? keyOf(position.occupant) : ''
          const known = position.occupant && !available.some(item => keyOf(item) === current)
          const vine = incoming.get(positionId)

          return (
            <article data-position-id={positionId} key={positionId}>
              <div className="spqr-workflow-position-heading"><b>{index + 1}</b><strong>{position.label}</strong></div>
              <label>
                Occupant
                <select aria-label={`${position.label} occupant`} onChange={event => assign(positionId, event.target.value)} value={current}>
                  <option value="">Unassigned</option>
                  {known && <option value={current}>{position.occupant!.slot} · {position.occupant!.agentId} · offline</option>}
                  {available.map(item => <option key={keyOf(item)} value={keyOf(item)}>{item.slot} · {item.agentId}{item.enabled ? '' : ' · unavailable'}</option>)}
                </select>
              </label>
              <label>
                Grapevine from
                <select aria-label={`${position.label} grapevine source`} onChange={event => connect(positionId, event.target.value)} value={vine?.source ?? ''}>
                  <option value="">No vine</option>
                  {layout.positionOrder.filter(id => id !== positionId).map(id => <option key={id} value={id}>{layout.positions[id]!.label}</option>)}
                </select>
              </label>
            </article>
          )
        })}
      </div>
      {Object.keys(discovery.data?.slotErrors ?? {}).length > 0 && (
        <p className="spqr-workflow-created" role="status">Some providers are offline; healthy positions remain available.</p>
      )}
      {discovery.error && <p className="spqr-workflow-created" role="status">Bridge unavailable; saved positions remain intact.</p>}
      {created && <p aria-live="polite" className="spqr-workflow-created">{created}</p>}
      {createOpen && <WorkflowBotCreator onClose={() => setCreateOpen(false)} onCreated={handleCreated} />}
    </section>
  )
}
