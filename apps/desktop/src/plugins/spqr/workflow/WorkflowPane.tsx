import './workflow.css'

import { Button } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'

import type { RosterRow } from '../../hermes-bots/types'
import { EMPERORS, loadEmperor, saveEmperor } from '../bridge/emperors'
import type { BridgeApi, BridgeStatus } from '../bridge/types'

import { useWorkflowDiscovery } from './discovery'
import {
  assignWorkflowOccupant,
  plugWorkflowVine,
  unplugWorkflowVine,
  type WorkflowOccupant
} from './layout'
import { PositionsGraph } from './PositionsGraph'
import { $workflowLayout, updateWorkflowLayout } from './store'
import { WorkflowBotCreator } from './WorkflowBotCreator'

const parseKey = (value: string): WorkflowOccupant | null => {
  const [slot, agentId] = value.split('\0')

  return slot && agentId ? { slot, agentId } : null
}

/**
 * The Bridge, in the workflow column: the emperor's throne on top, and the
 * vineyard of fixed positions beneath it. Positions stay put while occupants
 * and grapevines are plugged, moved, or removed independently.
 */
export function WorkflowPane({ api = window.hermesDesktop?.spqrBridge }: { api?: BridgeApi } = {}) {
  const layout = useStore($workflowLayout)
  const [createOpen, setCreateOpen] = useState(false)
  const [created, setCreated] = useState('')
  const [emperor, setEmperor] = useState(loadEmperor)
  const [status, setStatus] = useState<BridgeStatus | null>(null)
  const discovery = useWorkflowDiscovery(api)
  const available = discovery.data?.occupants ?? []

  useEffect(() => {
    if (!api) {return}
    let live = true

    void api.status().then(next => live && setStatus(next)).catch(() => undefined)

    return () => {
      live = false
    }
  }, [api])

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

  const delegator = layout.positionOrder[0]
  const brain = delegator ? layout.positions[delegator]?.occupant ?? null : null

  return (
    <section aria-label="Workflow positions" className="spqr-workflow-pane" data-slot="spqr_workflow_pane">
      <header>
        <div><span>Workflow</span><strong>Positions &amp; grapevines</strong></div>
        <Button onClick={() => setCreateOpen(true)} size="sm" variant="outline">Create custom bot</Button>
      </header>

      <div className="spqr-workflow-throne" data-crowned={brain ? '' : undefined}>
        <span className="spqr-workflow-inscription">Imperator</span>
        <strong className="spqr-workflow-emperor">{emperor.name}</strong>
        <span className="spqr-workflow-emperor-title">{emperor.title}</span>
        <p className="spqr-workflow-brain">
          <span>Brain</span>
          <b>{brain ? `${brain.slot} · ${brain.agentId}` : 'Unassigned'}</b>
        </p>
        <div className="spqr-workflow-throne-row">
          <label>
            Emperor
            <select
              aria-label="Emperor"
              onChange={event => {
                saveEmperor(event.target.value)
                setEmperor(EMPERORS.find(item => item.id === event.target.value) ?? EMPERORS[0]!)
              }}
              value={emperor.id}
            >
              {EMPERORS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          {status && (
            <span className={status.daemonRunning ? 'bridge-pill ok' : 'bridge-pill bad'}>
              {status.daemonRunning ? 'Bridge daemon running' : 'Bridge off'}
            </span>
          )}
        </div>
      </div>

      <p className="spqr-workflow-note">Positions stay fixed. Agents and vines can be plugged, moved, or removed independently.</p>

      <PositionsGraph available={available} layout={layout} onAssign={assign} onConnect={connect} />

      {Object.keys(discovery.data?.slotErrors ?? {}).length > 0 && (
        <p className="spqr-workflow-created" role="status">Some providers are offline; healthy positions remain available.</p>
      )}
      {discovery.error && <p className="spqr-workflow-created" role="status">Bridge unavailable; saved positions remain intact.</p>}
      {created && <p aria-live="polite" className="spqr-workflow-created">{created}</p>}
      {createOpen && <WorkflowBotCreator onClose={() => setCreateOpen(false)} onCreated={handleCreated} />}
    </section>
  )
}
