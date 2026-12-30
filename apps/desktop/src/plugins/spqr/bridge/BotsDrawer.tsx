import { Button, Input, Textarea } from '@hermes/plugin-sdk'
import { type Ref, useState } from 'react'

import { type BridgeBot, removeBridgeBot, upsertBridgeBot } from './bots'
import { agentChoiceLabel, agentProblem } from './roster'
import type { BridgeAgent } from './types'

/** Recruits: saved presets (a base agent, default access, standing notes) a tile can hold. */
export function BotsDrawer({ agents, bots, slot, onChange, ref }: {
  agents: Array<BridgeAgent & { slot: string }>
  bots: BridgeBot[]
  slot: string
  onChange: (next: BridgeBot[]) => void
  ref?: Ref<HTMLElement>
}) {
  const problemOf = (agentId: string) => {
    const agent = agents.find(item => item.id === agentId)

    return agent ? agentProblem(agent) : ''
  }
  const blank = (): BridgeBot => ({ id: '', name: '', slot, agentId: '', notes: '', defaultAccess: 'read_only' })
  const [draft, setForm] = useState<BridgeBot | null>(null)
  const form = draft?.id && !bots.some(bot => bot.id === draft.id) ? null : draft

  const save = () => {
    if (!form || !form.name.trim() || !form.slot || !form.agentId) {return}
    const id = form.id || `${form.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}`
    onChange(upsertBridgeBot(bots, { ...form, id, name: form.name.trim() }))
    setForm(null)
  }

  return (
    <section aria-label="Recruits" className="praetorium-bots" ref={ref}>
      <details open>
        <summary>Recruits{bots.length ? ` · ${bots.length}` : ''}</summary>
        {!bots.length && !form && <p className="bridge-muted">A recruit is an agent with your own notes and access. Put one on a Praetorium tile like any agent.</p>}
        <ul>
          {bots.map(bot => (
            <li key={bot.id}>
              <strong>{bot.name}</strong>
              <span>{bot.agentId} · {bot.defaultAccess === 'write' ? 'write' : 'read only'}</span>
              <Button onClick={() => setForm({ ...bot })} size="sm" variant="ghost">Edit</Button>
              <Button onClick={() => onChange(removeBridgeBot(bots, bot.id))} size="sm" variant="ghost">Delete</Button>
              {problemOf(bot.agentId) && <span className="bridge-bot-problem" role="status">{problemOf(bot.agentId)}</span>}
            </li>
          ))}
        </ul>
        {!form && <Button onClick={() => setForm(blank())} size="sm" variant="outline">Create recruit</Button>}
        {form && (
          <div className="bridge-bot-form">
            <label>Name<Input aria-label="Recruit name" onChange={event => setForm({ ...form, name: event.target.value })} value={form.name} /></label>
            <label>Base agent
              <select
                aria-label="Recruit base agent"
                onChange={event => {
                  const [nextSlot, agentId] = event.target.value.split('\0')
                  setForm({ ...form, slot: nextSlot ?? '', agentId: agentId ?? '' })
                }}
                value={form.slot && form.agentId ? `${form.slot}\0${form.agentId}` : ''}
              >
                <option value="">Choose agent</option>
                {agents.map(agent => (
                  <option key={`${agent.slot}\0${agent.id}`} value={`${agent.slot}\0${agent.id}`}>
                    {agentChoiceLabel(agent)}
                  </option>
                ))}
              </select>
            </label>
            {problemOf(form.agentId) && <p className="bridge-muted" role="status">{problemOf(form.agentId)}</p>}
            <label>Default access
              <select aria-label="Recruit default access" onChange={event => setForm({ ...form, defaultAccess: event.target.value as BridgeBot['defaultAccess'] })} value={form.defaultAccess}>
                <option value="read_only">Read only</option>
                <option value="write">Write</option>
              </select>
            </label>
            <label>Standing notes<Textarea aria-label="Recruit notes" onChange={event => setForm({ ...form, notes: event.target.value })} rows={3} value={form.notes} /></label>
            <div className="praetorium-row">
              <Button disabled={!form.name.trim() || !form.agentId} onClick={save}>Save recruit</Button>
              <Button onClick={() => setForm(null)} size="sm" variant="ghost">Cancel</Button>
            </div>
          </div>
        )}
      </details>
    </section>
  )
}
