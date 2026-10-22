import './bridge.css'

import { Button, Input, Textarea } from '@hermes/plugin-sdk'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { useBridgeText } from './i18n'
import type { BridgeAgents, BridgeApi, BridgeStatus, BridgeTask, StoredJob } from './types'

const POLL_MS = 4000

type SlotState = { agents?: BridgeAgents; error?: string }

function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)

  // Electron prefixes IPC rejections with the channel; the bridge's reason is what matters.
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

function age(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))

  if (s < 60) {return `${s}s ago`}

  if (s < 3600) {return `${Math.round(s / 60)}m ago`}

  return `${Math.round(s / 3600)}h ago`
}

/** One page for the whole bridge: slot health, delegation, and the jobs started from here. */
export function BridgeView({ api = window.hermesDesktop?.spqrBridge }: { api?: BridgeApi } = {}) {
  const t = useBridgeText()
  const [status, setStatus] = useState<BridgeStatus | null>(null)
  const [slots, setSlots] = useState<Record<string, SlotState>>({})
  const [jobs, setJobs] = useState<StoredJob[]>([])
  const [error, setError] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [task, setTask] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [grant, setGrant] = useState('')
  const [write, setWrite] = useState(false)
  const [starting, setStarting] = useState(false)
  const [open, setOpen] = useState<{ job: StoredJob; view?: BridgeTask; error?: string } | null>(null)

  const refresh = useCallback(async () => {
    if (!api) {return}

    try {
      const next = await api.status()
      setStatus(next)
      setJobs(await api.jobs())
      setError('')
      setWorkspace(current => current || `${next.repo}/workspaces`)
      setFrom(current => (current && next.slots.includes(current) ? current : (next.slots[0] ?? '')))

      if (!next.daemonRunning || !next.scriptFound) {return}
      await Promise.all(
        next.slots.map(async slot => {
          try {
            const agents = await api.agents(slot)
            setSlots(prev => ({ ...prev, [slot]: { agents } }))
          } catch (e) {
            setSlots(prev => ({ ...prev, [slot]: { error: message(e) } }))
          }
        })
      )
    } catch (e) {
      setError(message(e))
    }
  }, [api])

  useEffect(() => {
    void refresh()
  }, [refresh])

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

  const fromAgents = useMemo(() => slots[from]?.agents?.agents ?? [], [slots, from])

  useEffect(() => {
    if (!fromAgents.some(agent => agent.id === to)) {
      setTo(fromAgents.find(agent => agent.enabled)?.id ?? fromAgents[0]?.id ?? '')
    }
  }, [fromAgents, to])

  const start = async () => {
    if (!api || !from || !to || !task.trim()) {return}
    setStarting(true)
    setError('')

    try {
      await api.start({
        slot: from,
        agent_id: to,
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
        <Button onClick={() => void refresh()} size="sm" variant="outline">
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

      <section aria-label={t('slots')} className="bridge-slots">
        {status?.slots.map(slot => {
          const state = slots[slot]

          return (
            <article className="bridge-slot" key={slot}>
              <h2>{slot}</h2>
              {!state && status.daemonRunning && <p className="bridge-muted">{t('loading')}</p>}
              {state?.error && <p className="bridge-error">{state.error}</p>}
              {state?.agents && (
                <>
                  <p className="bridge-muted">{t('canTask')}</p>
                  {state.agents.agents.length ? (
                    <ul>
                      {state.agents.agents.map(agent => (
                        <li key={agent.id} title={agent.description}>
                          <span className={agent.enabled ? 'bridge-dot ok' : 'bridge-dot off'} />
                          {agent.id} <span className="bridge-muted">{agent.enabled ? t('enabled') : t('disabled')}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="bridge-muted">{t('noAgents')}</p>
                  )}
                </>
              )}
            </article>
          )
        })}
      </section>

      <div className="bridge-columns">
        <section aria-label={t('delegate')} className="bridge-panel">
          <h2>{t('delegate')}</h2>
          <label>
            {t('from')}
            <select onChange={e => setFrom(e.target.value)} value={from}>
              {status?.slots.map(slot => (
                <option key={slot} value={slot}>
                  {slot}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('to')}
            <select onChange={e => setTo(e.target.value)} value={to}>
              {fromAgents.map(agent => (
                <option disabled={!agent.enabled} key={agent.id} value={agent.id}>
                  {agent.id}
                  {agent.enabled ? '' : ` (${t('disabled')})`}
                </option>
              ))}
            </select>
          </label>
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
          <Button disabled={starting || !from || !to || !task.trim() || !workspace.trim()} onClick={() => void start()}>
            {starting ? t('starting') : t('start')}
          </Button>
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
