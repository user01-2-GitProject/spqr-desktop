import './bridge.css'

import { Button, host, Input, Textarea } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { EMPERORS, loadEmperor, personaFor, saveEmperor, type EmperorOption } from './emperors'
import { buildEmperorTaskContext } from './emperor-prompt'
import { useBridgeText } from './i18n'
import { addWorkflowPosition, assignWorkflowOccupant, createWorkflowVineId, rememberWorkflowTaskLayout, moveWorkflowPosition, removeWorkflowPosition, replaceWorkflowVine, tidyWorkflowPositions, unplugWorkflowVine } from '../workflow/layout'
import { $workflowLayout, updateWorkflowLayout } from '../workflow/store'
import { $workflowDelegations, delegationTree, runDelegation, type Delegation } from '../workflow/delegation'
import { ACTION_ROOMS, JUDGMENT_ROOM, WORK_ROOM } from '../game/duty'
import { $everyoneChatDraft } from '../chat/everyone-draft'
import { raiseSpqrWindow } from '@/components/pane-shell/tree/spqr-floating-state'
import { $bridgeBotCreateRequested, loadBridgeBots, removeBridgeBot, saveBridgeBots, upsertBridgeBot, type BridgeBot } from './bots'
import { roman } from './roman'
import { Throne } from './Throne'
import { setSpqrSlot, useSpqrRoster } from './roster'
import { cancelSpqrTask, loadSpqrTask, spqrTaskKey, startSpqrTask, useSpqrTasks } from './tasks'
import type { BridgeApi, BridgeTask, StoredJob } from './types'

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


/** One window for the bridge, using the shared Workflow positions and vines. */
export function BridgeView({ api = window.spqrDesktop?.bridge }: { api?: BridgeApi } = {}) {
  const t = useBridgeText()
  const layout = useStore($workflowLayout)
  const botCreateRequested = useStore($bridgeBotCreateRequested)
  const roster = useSpqrRoster(api)
  const tasks = useSpqrTasks(api, roster.slot)
  const status = roster.status
  const bridgeAgents = roster.agents
  const jobs = tasks.jobs
  const [error, setError] = useState('')
  const [active, setActive] = useState<string | null>(null)
  const [task, setTask] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [grant, setGrant] = useState('')
  const [write, setWrite] = useState(false)
  const [starting, setStarting] = useState(false)
  const [daemonBusy, setDaemonBusy] = useState(false)
  const [emperor, setEmperor] = useState(loadEmperor)
  const [bots, setBots] = useState<BridgeBot[]>(loadBridgeBots)
  const [botForm, setBotForm] = useState<BridgeBot | null>(null)
  const [open, setOpen] = useState<{ job: StoredJob; view?: BridgeTask; error?: string } | null>(null)
  const [graphError, setGraphError] = useState('')
  const [batchTargets, setBatchTargets] = useState<string[] | null>(null)
  // The Colosseum room of the signature action that prepared the task, if any.
  const [actionRoom, setActionRoom] = useState<string | null>(null)
  const [emperorLine, setEmperorLine] = useState('')
  const [highlightJobs, setHighlightJobs] = useState(false)
  const jobsRef = useRef<HTMLElement>(null)

  const refresh = useCallback(async (forceTasks = false) => {
    if (!api) {return}

    try {
      const next = await roster.refetch(true)
      await tasks.refetch(forceTasks)
      setError('')
      if (next.status) {setWorkspace(current => current || next.status!.defaultWorkspace || `${next.status!.repo}/workspaces`)}
    } catch (e) {
      setError(message(e))
    }
  }, [api, roster.refetch, tasks.refetch])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const ready = Boolean(status?.daemonRunning && status.scriptFound)
  const delegator = layout.positions.delegator?.occupant

  const targetPosition = active ? layout.positions[active] : undefined
  const target = targetPosition?.occupant
  const targetBot = target?.botId ? bots.find(bot => bot.id === target.botId) : undefined
  const signatureOptions = personaFor(emperor.id)?.signatureOptions ?? []
  const delegatedTargets = Object.values(layout.vines).filter(vine => vine.fromPositionId === 'delegator').map(vine => vine.toPositionId)
  const targetIds = batchTargets ?? (active ? [active] : [])
  const dispatchReady = targetIds.length > 0 && targetIds.every(id => {
    const occupant = layout.positions[id]?.occupant
    return Boolean(occupant && bridgeAgents.some(agent => agent.id === occupant.agentId && agent.enabled))
  })

  // Where a task given to the chosen position will travel along its grapevines.
  const delegationPreview = batchTargets === null && active ? delegationTree(layout, active) : null
  const vinedHelpers = delegationPreview ? countHelpers(delegationPreview) : 0
  const delegations = useStore($workflowDelegations)
  const [delegationId, setDelegationId] = useState<string | null>(null)
  const currentDelegation = delegations.find(item => item.id === delegationId) ?? null

  useEffect(() => {setWrite(targetBot?.defaultAccess === 'write')}, [targetBot])

  useEffect(() => {
    if (!roster.slot) {return}
    const known = new Set(bridgeAgents.map(agent => agent.id))
    setBots(current => {
      const next = current.map(bot => known.has(bot.agentId) ? { ...bot, slot: roster.slot } : bot)

      if (next.some((bot, index) => bot.slot !== current[index]?.slot)) {saveBridgeBots(next)}

      return next
    })
  }, [bridgeAgents, roster.slot])

  const openBotForm = useCallback(() => {
    setBotForm({ id: '', name: '', slot: roster.slot, agentId: '', notes: '', defaultAccess: 'read_only' })
  }, [roster.slot])

  useEffect(() => {
    if (!botCreateRequested) {return}
    openBotForm()
    $bridgeBotCreateRequested.set(false)
  }, [botCreateRequested, openBotForm])

  const saveBotsNow = (next: BridgeBot[]) => {
    setBots(next)
    saveBridgeBots(next)
  }

  const selectOccupant = (positionId: string, value: string) => {
    if (!value) {
      updateWorkflowLayout(current => assignWorkflowOccupant(current, positionId, null))
      return
    }
    const [kind, identity, rawAgentId] = value.split('\0')
    const bot = kind === 'bot' ? bots.find(item => item.id === identity) : undefined
    const occupant = bot
      ? { slot: bot.slot, agentId: bot.agentId, botId: bot.id }
      : kind === 'agent' && identity && rawAgentId ? { slot: identity, agentId: rawAgentId } : null
    updateWorkflowLayout(current => assignWorkflowOccupant(current, positionId, occupant))
  }

  const saveBotForm = () => {
    if (!botForm || !botForm.name.trim() || !botForm.slot || !botForm.agentId) {return}
    const bot = { ...botForm, id: botForm.id || `${botForm.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}`, name: botForm.name.trim() }
    saveBotsNow(upsertBridgeBot(bots, bot))
    setBotForm(null)
  }

  const accessFor = (botId?: string) => write ? 'write' as const : bots.find(item => item.id === botId)?.defaultAccess ?? 'read_only'

  /** One task, along the chosen position's grapevines (see workflow/delegation.ts). */
  const delegate = async (rootId: string) => {
    const jobsByTask = new Map<string, StoredJob>()
    const run = runDelegation(layout, rootId, task.trim(), {
      emperorContext: buildEmperorTaskContext(emperor),
      extraFor: node => (node.occupant.botId ? bots.find(item => item.id === node.occupant.botId)?.notes : undefined) || undefined,
      start: async ({ occupant, task: text, context, combines }) => {
        const started = await startSpqrTask(api!, {
          agent_id: occupant.agentId,
          task: text,
          workspace: workspace.trim(),
          grant_id: grant.trim() || undefined,
          access: accessFor(occupant.botId),
          context
        }, combines ? JUDGMENT_ROOM : actionRoom ?? WORK_ROOM)
        jobsByTask.set(started.view.task_id, started.job)
        rememberWorkflowTaskLayout(started.view.task_id, layout)
        setOpen(started)

        return { taskId: started.view.task_id }
      },
      wait: async taskId => {
        const job = jobsByTask.get(taskId)!
        let view: BridgeTask = await api!.get({ slot: job.slot, task_id: taskId, wait_seconds: 5 })

        while (!view.terminal) {view = await api!.get({ slot: job.slot, task_id: taskId, wait_seconds: 5 })}

        await loadSpqrTask(api!, job).catch(() => undefined)

        return view.state === 'succeeded'
          ? { ok: true, text: view.result_text?.trim() || '(no answer)' }
          : { ok: false, text: view.error || view.stderr_tail?.trim() || `Task ${view.state}.` }
      },
      onUpdate: (next: Delegation) => setDelegationId(next.id)
    })

    return run
  }

  const start = async () => {
    const recipients = targetIds.flatMap(id => {
      const occupant = layout.positions[id]?.occupant
      const agent = occupant && bridgeAgents.find(item => item.id === occupant.agentId)
      const bot = occupant?.botId ? bots.find(item => item.id === occupant.botId) : undefined
      return occupant && agent?.enabled ? [{ occupant, bot }] : []
    })
    if (!api || !recipients.length || recipients.length !== targetIds.length || !task.trim()) {return}
    setStarting(true)
    setError('')

    try {
      if (batchTargets === null && active) {
        // A single position: the task follows its grapevines and comes back.
        const pending = delegate(active)
        setTask('')
        setActionRoom(null)
        const finished = await pending

        if (finished.state === 'failed') {setError(finished.error ?? 'The task failed.')}

        return
      }

      // Several positions at once (the Hypogeum dispatch): the same task to
      // each. Workers never get the emperor's persona.
      for (const { occupant, bot } of recipients) {
        const started = await startSpqrTask(api, {
          agent_id: occupant.agentId,
          task: task.trim(),
          workspace: workspace.trim(),
          grant_id: grant.trim() || undefined,
          access: write ? 'write' : bot?.defaultAccess ?? 'read_only',
          context: bot?.notes || undefined
        }, actionRoom ?? ACTION_ROOMS['dispatch-legion'])
        rememberWorkflowTaskLayout(started.view.task_id, layout)
        setOpen(started)
      }
      setTask('')
      setBatchTargets(null)
      setActionRoom(null)
    } catch (e) {
      setError(message(e))
    } finally {
      setStarting(false)
    }
  }

  const reveal = (paneId: string) => {
    host.revealPane(paneId)
    raiseSpqrWindow(paneId)
  }

  const chooseSignature = (option: EmperorOption) => {
    setEmperorLine(option.action === null ? option.offer : '')
    setActionRoom(option.action ? ACTION_ROOMS[option.action] ?? null : null)
    switch (option.action) {
      case 'tend-library':
        setBatchTargets(null)
        setActive(delegatedTargets[0] ?? null)
        setTask('Tend the Library of Alexandria: tidy, link and summarise the shared notes touched by recent work.')
        reveal('spqr:chats')
        break
      case 'ask-feynman':
        reveal('spqr:feynman')
        break
      case 'convene-curia':
        setBatchTargets(null)
        setTask('In the Colosseum Podium (the senatorial terrace), convene the agents to deliberate on this question and return their reasons and recommendation.')
        break
      case 'hold-hearing':
        setBatchTargets(null)
        setTask('In the Colosseum Pulvinar (the imperial box), hold a hearing on the completed work: examine the evidence, identify defects, and give a reasoned judgment.')
        break
      case 'audit-records':
        setBatchTargets(null)
        setTask('In the Colosseum Armamentarium (the equipment store), audit the task records and report what ran, what changed, and what remains uncertain.')
        break
      case 'dispatch-legion':
        setBatchTargets(delegatedTargets)
        setActive(delegatedTargets[0] ?? null)
        setTask('In the Colosseum Hypogeum (the service tunnels below the arena), divide this work among the selected vined agents. Give each a bounded part and report their results together.')
        break
      case 'rest-in-gardens':
        setHighlightJobs(true)
        jobsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
        break
      case 'group-address':
        $everyoneChatDraft.set('Address every enabled SPQR Bridge agent: ')
        reveal('everyone')
        break
      case null:
        break
      default:
        break
    }
  }

  const show = async (job: StoredJob) => {
    setOpen({ job })

    try {
      const view = await loadSpqrTask(api!, job)
      setOpen(current => (current?.job.task_id === job.task_id ? { job, view } : current))
    } catch (e) {
      setOpen(current => (current?.job.task_id === job.task_id ? { job, error: message(e) } : current))
    }
  }

  const cancel = async (job: StoredJob) => {
    try {
      await cancelSpqrTask(api!, job)
    } catch (e) {
      setError(message(e))
    }
  }

  const setDaemonEnabled = async (enabled: boolean) => {
    if (!api) {return}
    setDaemonBusy(true)
    setError('')

    try {
      await api.setDaemonEnabled(enabled)
      await roster.refetch(true)
      await tasks.refetch(true)
    } catch (e) {
      setError(message(e))
      await refresh()
    } finally {
      setDaemonBusy(false)
    }
  }

  if (!api) {return <div className="spqr-bridge">{t('daemonDown')}</div>}

  const openView = open ? tasks.details[spqrTaskKey(open.job.slot, open.job.task_id)] ?? open.view : undefined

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
        {status && (
          <Button
            disabled={daemonBusy || (!status.daemonRunning && !status.scriptFound)}
            onClick={() => void setDaemonEnabled(!status.daemonRunning)}
            size="sm"
            variant={status.daemonRunning ? 'destructive' : 'default'}
          >
            {daemonBusy ? (status.daemonRunning ? t('stopping') : t('startingDaemon')) :
              status.daemonRunning ? t('turnOff') : t('turnOn')}
          </Button>
        )}
        <Button onClick={() => void refresh(true)} size="sm" variant="outline">
          {t('refresh')}
        </Button>
      </header>

      {status?.daemonRunning && <p className="bridge-safety-note" role="note">{t('stopWarning')}</p>}

      {(error || roster.error) && <p className="bridge-error" role="alert">{error || roster.error}</p>}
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

      {status?.slots.length ? <label className="bridge-slot-setting">
        <span>SPQR slot</span>
        <select aria-label="SPQR slot" onChange={event => void setSpqrSlot(api, event.target.value)} value={roster.slot}>
          {status.slots.map(slot => <option key={slot} value={slot}>{slot}</option>)}
        </select>
      </label> : null}

      {ready && !bridgeAgents.length && <p className="bridge-muted">{t('loading')}</p>}
      {graphError && <p className="bridge-error" role="alert">{graphError}</p>}

      <Throne
        active={active}
        agents={bridgeAgents}
        layout={layout}
        crowned={Boolean(ready && delegator && bridgeAgents.some(agent => agent.id === delegator.agentId && agent.slot === delegator.slot))}
        emperor={emperor}
        onAddVine={(from, to) => {
          setActive(null)
          setGraphError('')
          const id = createWorkflowVineId()
          updateWorkflowLayout(current => {
            const next = replaceWorkflowVine(current, id, from, to)
            if (next === current) {setGraphError('That vine would create a cycle or connect an invalid position.')}
            return next
          })
        }}
        onMoveVine={(id, from, to) => {
          setGraphError('')
          updateWorkflowLayout(current => {
            const next = replaceWorkflowVine(current, id, from, to)
            if (next === current) {setGraphError('That move would create a cycle or connect an invalid position.')}
            return next
          })
        }}
        onCutVine={id => updateWorkflowLayout(current => unplugWorkflowVine(current, id))}
        onMovePosition={(id, at) => updateWorkflowLayout(current => moveWorkflowPosition(current, id, at))}
        onTidy={() => updateWorkflowLayout(tidyWorkflowPositions)}
        onEmperor={id => {
          saveEmperor(id)
          setEmperor(EMPERORS.find(e => e.id === id) ?? EMPERORS[0])
        }}
        onGiveTask={id => {setBatchTargets(null); setActive(id)}}
        text={{
          emperor: 'Emperor',
          giveTask: t('giveTask'),
          ready: t('enabled'),
          idle: t('disabled'),
          dragHint: 'Drag between positions to connect a grape vine'
        }}
      />

      <section aria-label="Emperor's counsel" className="bridge-panel bridge-signatures">
        <h2>{emperor.name} offers</h2>
        <div>{signatureOptions.map((option, index) => <article key={`${option.label}:${index}`}>
          <Button onClick={() => chooseSignature(option)} size="sm" variant="outline" title={option.offer}>{option.label}</Button>
          <p>{option.offer}</p>
        </article>)}</div>
        {emperorLine && <p aria-live="polite" className="bridge-emperor-line">{emperorLine}</p>}
      </section>

      <section aria-label="Bridge positions" className="bridge-panel bridge-position-editor">
        <header>
          <div><h2>Positions</h2><p className="bridge-muted">Agent availability is read-only; change it in the SPQR bridge registry.</p></div>
          <Button onClick={() => updateWorkflowLayout(addWorkflowPosition)} size="sm" variant="outline">+ Position</Button>
        </header>
        {layout.positionOrder.filter(id => id !== 'delegator').map(id => {
          const position = layout.positions[id]!
          const occupant = position.occupant
          const current = occupant?.botId ? `bot\0${occupant.botId}` : occupant ? `agent\0${occupant.slot}\0${occupant.agentId}` : ''
          return <article key={id}>
            <strong>{position.label}</strong>
            <label>{position.label} occupant
              <select aria-label={`${position.label} occupant`} onChange={event => selectOccupant(id, event.target.value)} value={current}>
                <option value="">Unassigned</option>
                {bridgeAgents.map(agent => <option key={`${agent.slot}\0${agent.id}`} value={`agent\0${agent.slot}\0${agent.id}`}>
                  {agent.slot} · {agent.id} · {agent.adapter} · access: {agent.access_modes.join(', ') || 'none'} · grant write: {agent.write_possible_with_grant ? 'possible' : 'no'} · {agent.enabled ? 'enabled' : 'disabled'} · limits: {agent.limitations.join('; ') || 'none'}
                </option>)}
                {bots.map(bot => <option key={bot.id} value={`bot\0${bot.id}`}>{bot.name} · {bot.slot}/{bot.agentId} · {bot.defaultAccess} · SPQR bot</option>)}
                {occupant && !current.startsWith('bot\0') && !bridgeAgents.some(agent => agent.slot === occupant.slot && agent.id === occupant.agentId) && <option value={current}>{occupant.slot} · {occupant.agentId} · unavailable</option>}
                {occupant?.botId && !bots.some(bot => bot.id === occupant.botId) && <option value={current}>Missing bot preset · {occupant.slot}/{occupant.agentId}</option>}
              </select>
            </label>
            <Button onClick={() => updateWorkflowLayout(layoutNow => removeWorkflowPosition(layoutNow, id))} size="sm" variant="ghost">Remove position</Button>
          </article>
        })}
      </section>

      <section aria-label="SPQR bots" className="bridge-panel bridge-bots">
        <header><h2>SPQR bots</h2><Button onClick={openBotForm} size="sm" variant="outline">Add agent</Button></header>
        {bots.map(bot => <article key={bot.id}>
          <strong>{bot.name}</strong><span>{bot.slot} · {bot.agentId} · {bot.defaultAccess}</span>
          <Button onClick={() => setBotForm({ ...bot })} size="sm" variant="ghost">Edit</Button>
          <Button onClick={() => saveBotsNow(removeBridgeBot(bots, bot.id))} size="sm" variant="ghost">Delete</Button>
        </article>)}
        {botForm && <div className="bridge-bot-form">
          <label>Name<Input aria-label="Bot name" onChange={event => setBotForm({ ...botForm, name: event.target.value })} value={botForm.name} /></label>
          <label>Base agent<select aria-label="Bot base agent" onChange={event => {const [slot, agentId] = event.target.value.split('\0'); setBotForm({ ...botForm, slot: slot ?? '', agentId: agentId ?? '' })}} value={botForm.slot && botForm.agentId ? `${botForm.slot}\0${botForm.agentId}` : ''}>
            <option value="">Choose agent</option>{bridgeAgents.map(agent => <option key={`${agent.slot}\0${agent.id}`} value={`${agent.slot}\0${agent.id}`}>{agent.slot} · {agent.id} · {agent.enabled ? 'enabled' : 'disabled'}</option>)}
          </select></label>
          <label>Default access<select aria-label="Bot default access" onChange={event => setBotForm({ ...botForm, defaultAccess: event.target.value as BridgeBot['defaultAccess'] })} value={botForm.defaultAccess}><option value="read_only">Read only</option><option value="write">Write</option></select></label>
          <label>Standing notes<Textarea aria-label="Bot notes" onChange={event => setBotForm({ ...botForm, notes: event.target.value })} rows={3} value={botForm.notes} /></label>
          <Button disabled={!botForm.name.trim() || !botForm.agentId} onClick={saveBotForm}>Save bot</Button>
          <Button onClick={() => setBotForm(null)} size="sm" variant="ghost">Cancel</Button>
        </div>}
      </section>

      <div className="bridge-columns">
        <section aria-label={t('taskFor')} className="bridge-panel">
          <h2>
            {batchTargets !== null ? `Dispatch to ${batchTargets.length} selected positions` : target ? `${targetPosition?.label}: ${targetBot?.name ?? target.agentId} (${target.slot} → ${target.agentId})` : t('taskFor')}
          </h2>
          {!target && batchTargets === null && <p className="bridge-muted">{t('pickMember')}</p>}
          {(target || batchTargets !== null || task.trim()) && (
            <>
              {batchTargets !== null && <fieldset className="bridge-dispatch-targets">
                <legend>Vined Delegator targets</legend>
                {delegatedTargets.map(id => {
                  const position = layout.positions[id]!
                  const occupant = position.occupant
                  const availableAgent = occupant && bridgeAgents.find(agent => agent.slot === occupant.slot && agent.id === occupant.agentId)
                  return <label key={id}>
                    <input checked={batchTargets.includes(id)} disabled={!availableAgent?.enabled} onChange={() => setBatchTargets(current => current?.includes(id) ? current.filter(item => item !== id) : [...(current ?? []), id])} type="checkbox" />
                    {position.label} · {occupant ? `${occupant.slot}/${occupant.agentId}` : 'unassigned'}{availableAgent?.enabled ? '' : ' · unavailable'}
                  </label>
                })}
              </fieldset>}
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
                disabled={starting || !dispatchReady || !task.trim() || !workspace.trim()}
                onClick={() => void start()}
              >
                {starting ? t('starting') : batchTargets !== null ? `Start ${batchTargets.length} tasks` : vinedHelpers ? `Delegate along ${roman(vinedHelpers)} ${vinedHelpers === 1 ? 'grapevine' : 'grapevines'}` : t('start')}
              </Button>
              {delegationPreview && vinedHelpers > 0 && (
                <p className="bridge-muted">
                  The task goes first to {helperLabels(delegationPreview).join(', ')}; their reports come back to {delegationPreview.label} ({delegationPreview.occupant.agentId}) for the final answer.
                </p>
              )}
            </>
          )}
        </section>

        {currentDelegation && <DelegationPanel delegation={currentDelegation} />}

        <section aria-label={t('jobs')} className="bridge-panel bridge-jobs" data-emperor-focus={highlightJobs || undefined} ref={jobsRef}>
          <h2>{t('jobs')}</h2>
          {!jobs.length && <p className="bridge-muted">{t('noJobs')}</p>}
          <ul>
            {jobs.map(job => (
              <li data-emperor-focus={highlightJobs && !job.terminal || undefined} key={`${job.slot}:${job.task_id}`}>
                <button className="bridge-job" onClick={() => void show(job)} type="button">
                  <span className={`bridge-state s-${job.state}`}>{job.state}</span>
                  <span className="bridge-route">
                    {job.slot} → {job.agent_id}
                  </span>
                  <span className="bridge-task" data-spqr-arabic="">
                    {job.task}
                  </span>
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
              {open.job.slot} → {open.job.agent_id} · {openView?.state ?? open.job.state}
            </h2>
            <Button onClick={() => setOpen(null)} size="sm" variant="ghost">
              {t('close')}
            </Button>
          </header>
          {open.error && <p className="bridge-error">{open.error}</p>}
          {openView?.error && (
            <>
              <h3>{t('error')}</h3>
              <pre>{openView.error}</pre>
            </>
          )}
          {openView?.result_text && (
            <>
              <h3>{t('result')}</h3>
              {/* Plain text on purpose: agent output is untrusted and never rendered as markup. */}
              <pre>{openView.result_text}</pre>
            </>
          )}
          {openView?.stderr_tail && (
            <>
              <h3>{t('stderr')}</h3>
              <pre>{openView.stderr_tail}</pre>
            </>
          )}
        </section>
      )}
    </div>
  )
}

function countHelpers(node: { children: { children: unknown[] }[] }): number {
  return node.children.reduce((total, child) => total + 1 + countHelpers(child as typeof node), 0)
}

function helperLabels(node: { children: { label: string; occupant: { agentId: string }; children: unknown[] }[] }): string[] {
  return node.children.flatMap(child => [`${child.label} (${child.occupant.agentId})`, ...helperLabels(child as typeof node)])
}

/** A task's journey along the grapevines: each step, then the final answer. */
function DelegationPanel({ delegation }: { delegation: Delegation }) {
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
