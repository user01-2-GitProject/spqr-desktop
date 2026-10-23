import { host } from '@hermes/plugin-sdk'
import { useEffect, useState } from 'react'

import { type Layout, LAYOUT_EVENT, loadLayout, loadTaskLayouts } from './bridge/layout'
import { roman } from './bridge/roman'

const W = 260
const H = 150

/** Read an arrangement now and again whenever the Bridge saves one. */
function useArrangement(taskId: null | string): Layout | null {
  const read = () => (taskId ? (loadTaskLayouts()[taskId] ?? null) : loadLayout())
  const [layout, setLayout] = useState<Layout | null>(read)

  useEffect(() => {
    const update = () => setLayout(taskId ? (loadTaskLayouts()[taskId] ?? null) : loadLayout())
    update()
    window.addEventListener(LAYOUT_EVENT, update)
    window.addEventListener('storage', update)

    return () => {
      window.removeEventListener(LAYOUT_EVENT, update)
      window.removeEventListener('storage', update)
    }
  }, [taskId])

  return layout
}

/**
 * The bust workflow at a glance: the Brain (I) and the Body members it
 * connects to (II, III, …). Shows the current arrangement, or the one a
 * selected task ran with. Clicking opens the full Bridge in the main view,
 * where arrangements are chosen and new connections made.
 */
export function WorkflowMini({ label, taskId }: { label?: string; taskId: null | string }) {
  const layout = useArrangement(taskId)
  const body = layout?.body ?? []
  const brainX = W / 2
  const brainY = 26
  const rowY = 104
  const step = body.length > 0 ? W / body.length : W
  const xs = body.map((_, i) => step * i + step / 2)

  return (
    <button
      className="spqr-wf"
      data-slot="spqr_workflow"
      onClick={() => host.navigate('/bridge')}
      title="Open the Bridge to arrange connections"
      type="button"
    >
      <span className="spqr-wf-caption">{label ?? 'Current arrangement'}</span>
      {layout?.brain ? (
        <svg aria-label="Bridge arrangement" role="img" viewBox={`0 0 ${W} ${H}`}>
          {xs.map((x, i) => (
            <line className="spqr-wf-edge" key={`e${i}`} x1={brainX} x2={x} y1={brainY + 14} y2={rowY - 13} />
          ))}
          <circle className="spqr-wf-brain" cx={brainX} cy={brainY} r={14} />
          <text className="spqr-wf-num" x={brainX} y={brainY}>
            {roman(1)}
          </text>
          <text className="spqr-wf-name" textAnchor="start" x={brainX + 22} y={brainY}>
            {layout.brain}
          </text>
          {xs.map((x, i) => (
            <g key={`n${i}`}>
              <circle className="spqr-wf-node" cx={x} cy={rowY} r={13} />
              <text className="spqr-wf-num" x={x} y={rowY}>
                {roman(i + 2)}
              </text>
              <text className="spqr-wf-name" x={x} y={rowY + 26}>
                {body[i]}
              </text>
            </g>
          ))}
        </svg>
      ) : (
        <span className="spqr-wf-empty">No arrangement yet. Open the Bridge to connect bots.</span>
      )}
    </button>
  )
}
