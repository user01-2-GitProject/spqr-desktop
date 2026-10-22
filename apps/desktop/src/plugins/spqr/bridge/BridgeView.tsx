import './bridge.css'

import { Button, Input, Textarea } from '@hermes/plugin-sdk'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { useBridgeText } from './i18n'
import { roman } from './roman'
import type { BridgeAgent, BridgeAgents, BridgeApi, BridgeStatus, BridgeTask, StoredJob } from './types'

const POLL_MS = 4000
// Window-local presentation choice (which slot is the Brain, who fills the Body); not bridge authority.
const LAYOUT_KEY = 'spqr-bridge:hierarchy:v1'

type Layout = { brain: string; body: string[] }

function loadLayout(): Layout | null {
  try {
    const value = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null')

    if (value && typeof value.brain === 'string' && Array.isArray(value.body)) {
      return { brain: value.brain, body: value.body.filter((id: unknown) => typeof id === 'string') }
    }
  } catch {
    /* Storage can be unavailable; the page works without a remembered layout. */
  }

  return null
}

function saveLayout(layout: Layout) {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout))
  } catch {
    /* Remembering the layout is a convenience only. */
  }
}

function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)

  // Electron prefixes IPC rejections with the channel; the bridge's reason is what matters.
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

function age(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))

  if (s < 60) {return `${roman(s)}s ago`}

  if (s < 3600) {return `${roman(Math.round(s / 60))}m ago`}

  return `${roman(Math.round(s / 3600))}h ago`
}

/** Placeholder bust for the Brain until there is real art. */
function Bust() {
  return (
    <svg aria-hidden="true" className="bridge-bust" viewBox="0 0 64 64">
      <circle cx="32" cy="22" fill="currentColor" r="12" />
      <path d="M10 60c0-13 10-22 22-22s22 9 22 22z" fill="currentColor" />
    </svg>
  )
}

/** Default Body: every agent the Brain may task, ready ones first. */
function defaultBody(agents: BridgeAgent[]): string[] {
  return [...agents].sort((a, b) => Number(b.enabled) - Number(a.enabled)).map(agent => agent.id)
}

/** One window for the bridge: the Brain on top, its Body underneath, tasks and jobs below. */
export function BridgeView({ api = window.hermesDesktop?.spqrBridge }: { api?: BridgeApi } = {}) {
  const t = useBridgeText()
  const [status, setStatus] = useState<BridgeStatus | null>(null)
  const [agentsBySlot, setAgentsBySlot] = useState<Record<string, { agents?: BridgeAgents; error?: string }>>({})
  const [jobs, setJobs] = useState<StoredJob[]>([])
  const [error, setError] = useState('')
  const [layout, setLayout] = useState<Layout>(() => loadLayout() ?? { brain: '', body: [] })
  const [active, setActive] = useState<number | null>(null)
  const [task, setTask] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [grant, setGrant] = useState('')
  const [write, setWrite] = useState(false)
  const [starting, setStarting] = useState(false)
  const [open, setOpen] = useState<{ job: StoredJob; view?: BridgeTask; error?: string } | null>(null)

  const loadAgents = useCallback(
    async (slot: string) => {
      if (!api || !slot) {return}

      try {
        const agents = await api.agents(slot)
        setAgentsBySlot(prev => ({ ...prev, [slot]: { agents } }))
      } catch (e) {
        setAgentsBySlot(prev => ({ ...prev, [slot]: { error: message(e) } }))
      }
    },
    [api]
  )

  const refresh = useCallback(async () => {
    if (!api) {return}

    try {
      const next = await api.status()
      setStatus(next)
      setJobs(await api.jobs())
      setError('')
      setWorkspace(current => current || next.defaultWorkspace || `${next.repo}/workspaces`)
      setLayout(current =>
        current.brain && next.slots.includes(current.brain) ? current : { brain: next.slots[0] ?? '', body: [] }
      )
    } catch (e) {
      setError(message(e))
    }
  }, [api])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const ready = Boolean(status?.daemonRunning && status.scriptFound)

  useEffect(() => {
    if (ready && layout.brain) {void loadAgents(layout.brain)}
  }, [ready, layout.brain, loadAgents])

  const brainOf = layout.brain
  const brainAgents = useMemo(() => agentsBySlot[brainOf]?.agents?.agents ?? [], [agentsBySlot, brainOf])

  // A fresh Brain (or one whose allowed agents changed) gets its whole allowed set as the Body.
  useEffect(() => {
    if (!brainAgents.length) {return}
    const allowed = new Set(brainAgents.map(agent => agent.id))

    setLayout(current => {
      // These agents belong to the Brain of this render; if the Brain changed since, leave it.
      if (current.brain !== brainOf) {return current}
      const kept = current.body.filter(id => allowed.has(id))

      if (kept.length && kept.length === current.body.length) {return current}

      return { ...current, body: kept.length ? kept : defaultBody(brainAgents) }
    })
  }, [brainAgents, brainOf])

  useEffect(() => {
    if (layout.brain) {saveLayout(layout)}
  }, [layout])

  // Keep running jobs fresh without hammering the daemon: one pass at a time.
  useEffect(() => {
    if (!api) {return}

    const live = jobs.filter(job => !job.terminal)

    if (!live.length) {return}
    let busy = false
    let stopped = false

    const timer = setInterval(async () => {
      if (busy) {return}
      busy = true

      try {
        await Promise.all(live.map(job => api.get({ slot: job.slot, task_id: job.task_id }).catch(() => null)))
        const next = await api.jobs()

        if (!stopped) {setJobs(next)}
      } finally {
        busy = false
      }
    }, POLL_MS)

    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [api, jobs])

  const setBrain = (brain: string) => {
    setActive(null)
    setLayout({ brain, body: [] })
  }

  const setMember = (index: number, id: string) =>
    setLayout(current => ({ ...current, body: current.body.map((value, i) => (i === index ? id : value)) }))

  const addMember = () => {
    const unused = brainAgents.find(agent => !layout.body.includes(agent.id)) ?? brainAgents[0]

    if (unused) {setLayout(current => ({ ...current, body: [...current.body, unused.id] }))}
  }

  const removeMember = (index: number) => {
    setActive(current => (current === index ? null : current !== null && current > index ? current - 1 : current))
    setLayout(current => ({ ...current, body: current.body.filter((_, i) => i !== index) }))
  }

  const target = active !== null ? layout.body[active] : undefined
  const targetAgent = brainAgents.find(agent => agent.id === target)

  const start = async () => {
    if (!api || !layout.brain || !target || !task.trim()) {return}
    setStarting(true)
    setError('')

    try {
      await api.start({
        slot: layout.brain,
        agent_id: target,
        task: task.trim(),
        workspace: workspace.trim(),
        grant_id: grant.trim() || undefined,
        access: write ? 'write' : 'read_only'
      })
      setTask('')
      setJobs(await api.jobs())
    } catch (e) {
      setError(message(e))
    } finally {
      setStarting(false)
    }
  }

  const show = async (job: StoredJob) => {
    setOpen({ job })

    try {
      const view = await api!.get({ slot: job.slot, task_id: job.task_id })
      setOpen(current => (current?.job.task_id === job.task_id ? { job, view } : current))
    } catch (e) {
      setOpen(current => (current?.job.task_id === job.task_id ? { job, error: message(e) } : current))
    }
  }

  const cancel = async (job: StoredJob) => {
    try {
      await api!.cancel({ slot: job.slot, task_id: job.task_id })
      setJobs(await api!.jobs())
    } catch (e) {
      setError(message(e))
    }
  }

  if (!api) {return <div className="spqr-bridge">{t('daemonDown')}</div>}

  const brainState = agentsBySlot[layout.brain]

  return (
    <div className="spqr-bridge">
      <header className="bridge-header">
        <div>
          <h1>{t('title')}</h1>
          <p>{t('subtitle')}</p>
        </div>
        {status && (
          <span className={status.daemonRunning ? 'bridge-pill ok' : 'bridge-pill bad'}>
            {status.daemonRunning ? t('daemonUp') : t('daemonDown')}
          </span>
        )}
        <Button onClick={() => void refresh().then(() => loadAgents(layout.brain))} size="sm" variant="outline">
          {t('refresh')}
        </Button>
      </header>

      {error && <p className="bridge-error" role="alert">{error}</p>}
      {status && !status.scriptFound && (
        <p className="bridge-error">
          {t('scriptMissing')} <code>{status.repo}</code>
        </p>
      )}
      {status && !status.slots.length && (
        <p className="bridge-error">
          {t('noSlots')} <code>{status.configDir}</code>
        </p>
      )}

      <section aria-label={t('hierarchy')} className="bridge-tree">
        <div className="bridge-brain">
          <Bust />
          <label>
            {t('brain')}
            <select onChange={e => setBrain(e.target.value)} value={layout.brain}>
              {status?.slots.map(slot => (
                <option key={slot} value={slot}>
                  {slot}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div aria-hidden="true" className="bridge-trunk" />

        {ready && !brainState && <p className="bridge-muted">{t('loading')}</p>}
        {brainState?.error && <p className="bridge-error">{brainState.error}</p>}
        {brainState?.agents && !brainAgents.length && <p className="bridge-muted">{t('noAgents')}</p>}

        {brainAgents.length > 0 && (
          <ul aria-label={t('body')} className="bridge-body">
            {layout.body.map((id, index) => {
              const agent = brainAgents.find(a => a.id === id)

              return (
                <li className={active === index ? 'bridge-member selected' : 'bridge-member'} key={`${index}:${id}`}>
                  <select
                    aria-label={`${t('member')} ${index + 1}`}
                    onChange={e => setMember(index, e.target.value)}
                    value={id}
                  >
                    {brainAgents.map(option => (
                      <option key={option.id} value={option.id}>
                        {option.id}
                      </option>
                    ))}
                  </select>
                  <span className="bridge-member-state" title={agent?.description}>
                    <span className={agent?.enabled ? 'bridge-dot ok' : 'bridge-dot off'} />
                    {agent?.enabled ? t('enabled') : t('disabled')}
                  </span>
                  <div className="bridge-member-actions">
                    <Button
                      disabled={!agent?.enabled}
                      onClick={() => setActive(index)}
                      size="sm"
                      variant={active === index ? 'default' : 'outline'}
                    >
                      {t('giveTask')}
                    </Button>
                    <Button aria-label={`${t('removeMember')} ${id}`} onClick={() => removeMember(index)} size="sm" variant="ghost">
                      ×
                    </Button>
                  </div>
                </li>
              )
            })}
            <li className="bridge-member bridge-add">
              <Button onClick={addMember} size="sm" variant="ghost">
                + {t('addMember')}
              </Button>
            </li>
          </ul>
        )}
      </section>

      <div className="bridge-columns">
        <section aria-label={t('taskFor')} className="bridge-panel">
          <h2>
            {target ? `${layout.brain} → ${target}` : t('taskFor')}
          </h2>
          {!target && <p className="bridge-muted">{t('pickMember')}</p>}
          {target && (
            <>
              <label>
                {t('task')}
                <Textarea onChange={e => setTask(e.target.value)} placeholder={t('taskPlaceholder')} rows={5} value={task} />
              </label>
              <label>
                {t('workspace')}
                <Input onChange={e => setWorkspace(e.target.value)} value={workspace} />
              </label>
              <label>
                {t('grant')}
                <Input maxLength={32} onChange={e => setGrant(e.target.value)} value={grant} />
              </label>
              <label className="bridge-check">
                <input checked={write} onChange={e => setWrite(e.target.checked)} type="checkbox" />
                {t('write')}
              </label>
              <Button
                disabled={starting || !targetAgent?.enabled || !task.trim() || !workspace.trim()}
                onClick={() => void start()}
              >
                {starting ? t('starting') : t('start')}
              </Button>
            </>
          )}
        </section>

        <section aria-label={t('jobs')} className="bridge-panel bridge-jobs">
          <h2>{t('jobs')}</h2>
          {!jobs.length && <p className="bridge-muted">{t('noJobs')}</p>}
          <ul>
            {jobs.map(job => (
              <li key={`${job.slot}:${job.task_id}`}>
                <button className="bridge-job" onClick={() => void show(job)} type="button">
                  <span className={`bridge-state s-${job.state}`}>{job.state}</span>
                  <span className="bridge-route">
                    {job.slot} → {job.agent_id}
                  </span>
                  <span className="bridge-task">{job.task}</span>
                  <span className="bridge-muted">{age(job.created_at)}</span>
                </button>
                {!job.terminal && (
                  <Button onClick={() => void cancel(job)} size="sm" variant="ghost">
                    {t('cancel')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>

      {open && (
        <section aria-label={t('result')} className="bridge-panel bridge-detail">
          <header>
            <h2>
              {open.job.slot} → {open.job.agent_id} · {open.view?.state ?? open.job.state}
            </h2>
            <Button onClick={() => setOpen(null)} size="sm" variant="ghost">
              {t('close')}
            </Button>
          </header>
          {open.error && <p className="bridge-error">{open.error}</p>}
          {open.view?.error && (
            <>
              <h3>{t('error')}</h3>
              <pre>{open.view.error}</pre>
            </>
          )}
          {open.view?.result_text && (
            <>
              <h3>{t('result')}</h3>
              {/* Plain text on purpose: agent output is untrusted and never rendered as markup. */}
              <pre>{open.view.result_text}</pre>
            </>
          )}
          {open.view?.stderr_tail && (
            <>
              <h3>{t('stderr')}</h3>
              <pre>{open.view.stderr_tail}</pre>
            </>
          )}
        </section>
      )}
    </div>
  )
}
