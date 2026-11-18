import '../bridge/bridge.css'

import type { Delegation } from './delegation'

/** A task's journey along the grapevines: each step, then the final answer. */
export function DelegationPanel({ delegation }: { delegation: Delegation }) {
  return (
    <section aria-label="Delegation" className="bridge-panel bridge-delegation" data-state={delegation.state}>
      <h2>Delegation · {delegation.state}</h2>
      <ol>
        {delegation.steps.map(step => (
          <li key={step.positionId}>
            <span className={`bridge-state s-${step.state}`}>{step.state}</span>{' '}
            {step.label} · {step.agentId}{step.combines ? ' · combines the reports' : ''}
            {step.error && <p className="bridge-error">{step.error}</p>}
          </li>
        ))}
      </ol>
      {delegation.result && <pre aria-label="Delegation result" className="bridge-result">{delegation.result}</pre>}
      {delegation.error && <p className="bridge-error">{delegation.error}</p>}
    </section>
  )
}
