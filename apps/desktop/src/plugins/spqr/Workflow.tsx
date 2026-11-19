import { host } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'

import { roman } from './bridge/roman'
import { loadWorkflowTaskLayouts, type WorkflowLayout } from './workflow/layout'
import { $workflowLayout } from './workflow/store'

const W = 260
const H = 150

function useArrangement(taskId: null | string): WorkflowLayout | null {
  const current = useStore($workflowLayout)

  return taskId ? (loadWorkflowTaskLayouts()[taskId] ?? null) : current
}

/** Compact read-only rendering of the chain of command edited in the Praetorium. */
export function WorkflowMini({ label, taskId }: { label?: string; taskId: null | string }) {
  const layout = useArrangement(taskId)
  const positions = layout?.positionOrder.map(id => layout.positions[id]!).filter(position => position.occupant) ?? []
  const step = W / Math.max(positions.length, 1)
  const points = new Map(positions.map((position, index) => [position.id, { x: step * index + step / 2, y: index === 0 ? 28 : 102 }]))

  return (
    <button className="spqr-wf" data-slot="spqr_workflow" onClick={() => host.revealPane('spqr:bridge')} aria-label={`${label ?? 'Current workflow'}: open the Praetorium`} type="button">
      <span className="spqr-wf-caption">{label ?? 'Current workflow'}</span>
      {positions.length ? (
        <svg aria-label="Workflow arrangement" role="img" viewBox={`0 0 ${W} ${H}`}>
          {Object.values(layout!.vines).map(vine => {
            const from = points.get(vine.fromPositionId)
            const to = points.get(vine.toPositionId)

            return from && to ? <line className="spqr-wf-edge" key={vine.id} x1={from.x} x2={to.x} y1={from.y} y2={to.y} /> : null
          })}
          {positions.map((position, index) => {
            const point = points.get(position.id)!

            return (
              <g key={position.id}>
                <circle className={index === 0 ? 'spqr-wf-brain' : 'spqr-wf-node'} cx={point.x} cy={point.y} r={index === 0 ? 14 : 13} />
                <text className="spqr-wf-num" x={point.x} y={point.y}>{roman(index + 1)}</text>
                <text className="spqr-wf-name" x={point.x} y={point.y + 25}>{position.occupant!.agentId}</text>
              </g>
            )
          })}
        </svg>
      ) : <span className="spqr-wf-empty">No positions assigned yet.</span>}
    </button>
  )
}
