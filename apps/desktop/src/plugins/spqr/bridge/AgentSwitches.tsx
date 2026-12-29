import { Button, Switch } from '@hermes/plugin-sdk'
import { useCallback, useEffect, useState } from 'react'

import { bridgeErrorText } from './roster'
import type { AgentSwitches as AgentList, AgentState, AgentSwitch, AgentSwitchApi } from './types'

const STATE_TEXT: Record<AgentState, string> = {
  on: 'On',
  off: 'Off',
  out_of_usage: 'Out of usage',
  not_set_up: 'Not set up'
}

function explain({ programMissing, state, unconfined, usageKnown }: AgentSwitch, note?: string): string {
  if (state === 'not_set_up') {
    return programMissing
      ? 'Its program is not installed on this computer.'
      : 'Rubicon does not accept its setup and does not say why here.'
  }

  if (state === 'out_of_usage') {return 'Turn it on to let it try again. That never uses paid credit.'}

  return [
    unconfined ? 'Not locked into a folder.' : '',
    state === 'on' && !usageKnown && !note ? 'SPQR can not see whether it has usage left.' : ''
  ].filter(Boolean).join(' ')
}

/** Every agent Rubicon knows, each with the switch that decides whether it gets jobs. */
export function AgentSwitches({ api, onSwitched }: { api: AgentSwitchApi; onSwitched: () => void }) {
  const [list, setList] = useState<AgentList | null>(null)
  const [pending, setPending] = useState<{ id: string; enabled: boolean } | null>(null)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      setList(await api.list())
    } catch (reason) {
      setList({ agents: [], problem: bridgeErrorText(reason) })
    }
  }, [api])

  useEffect(() => {void refresh()}, [refresh])

  const change = async (id: string, enabled: boolean) => {
    setPending({ id, enabled })
    setError('')

    try {
      setList(await api.set(id, enabled))
      onSwitched()
    } catch (reason) {
      setError(`${id} was not switched: ${bridgeErrorText(reason)}`)
      await refresh()
    } finally {
      setPending(null)
    }
  }

  return (
    <section aria-label="Agents on Rubicon" className="spqr-agent-switches">
      <header>
        <h4>Agents on Rubicon</h4>
        <Button disabled={Boolean(pending)} onClick={() => {setError(''); void refresh()}} size="sm" variant="ghost">Refresh</Button>
      </header>
      {error && <p className="spqr-agent-switches-error" role="alert">{error}</p>}
      {!list && <p>Asking Rubicon…</p>}
      {list?.problem && <p>{list.problem}</p>}
      {list?.note && <p>{list.note}</p>}
      {Boolean(list?.agents.length) && (
        <>
          <ul>
            {list!.agents.map(agent => {
              const switching = pending?.id === agent.id
              const checked = switching ? pending.enabled : agent.state === 'on'
              const detail = explain(agent, list!.note)

              return (
                <li key={agent.id}>
                  <div>
                    <strong>{agent.id}</strong>
                    <span data-state={agent.state}>{switching ? 'Switching…' : STATE_TEXT[agent.state]}</span>
                    {detail && <small>{detail}</small>}
                  </div>
                  <Switch
                    aria-label={agent.id}
                    checked={checked}
                    data-spqr-agent-switch={`${agent.id}:${checked ? 'off' : 'on'}`}
                    disabled={Boolean(pending) || agent.state === 'not_set_up'}
                    onCheckedChange={enabled => void change(agent.id, enabled)}
                  />
                </li>
              )
            })}
          </ul>
          <p>Off means no new jobs for that agent. A job that is running goes on, and you can still chat with the agent.</p>
          <p>Rubicon does not tell SPQR whether an agent is signed in.</p>
        </>
      )}
    </section>
  )
}
