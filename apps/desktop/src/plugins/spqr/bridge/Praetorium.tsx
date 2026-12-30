import './bridge.css'

import { Button, host, Input, raiseSpqrWindow, Textarea, Tip } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { $everyoneChatDraft } from '../chat/everyone-draft'
import { ACTION_ROOMS } from '../game/duty'
import { $workflowDelegations, type Delegation, type DelegationNode, delegationTree, DELEGATOR_ID } from '../workflow/delegation'
import { DelegationPanel } from '../workflow/DelegationPanel'
import {
  addWorkflowPosition,
  assignWorkflowOccupant,
  createWorkflowVineId,
  moveWorkflowPosition,
  rememberWorkflowTaskLayout,
  removeWorkflowPosition,
  replaceWorkflowVine,
  tidyWorkflowPositions,
  unplugWorkflowVine,
  type WorkflowOccupant
} from '../workflow/layout'
import { delegateThroughBridge } from '../workflow/runtime'
import { $workflowLayout, updateWorkflowLayout } from '../workflow/store'

import { saveBotsFreeingTiles } from './bot-store'
import { $bridgeBotCreateRequested, BRIDGE_BOTS_EVENT, type BridgeBot, loadBridgeBots, saveBridgeBots } from './bots'
import { BotsDrawer } from './BotsDrawer'
import { type EmperorOption, EMPERORS, loadEmperor, personaFor, saveEmperor } from './emperors'
import { useBridgeText } from './i18n'
import { roman } from './roman'
import { agentChoiceLabel, agentProblem, bridgeErrorText, jobRefusalText, setSpqrSlot, useSpqrRoster } from './roster'
import { cancelSpqrTask, loadSpqrTask, OUTSIDE_JOB_LABEL, spqrTaskKey, startedOutsideDesktop, startSpqrTask, useSpqrTasks } from './tasks'
import { type OccupantChoice, positionTitle, Throne } from './Throne'
import type { BridgeApi, BridgeTask, StoredJob } from './types'

/** Status and jobs are re-read this often while the window is open (it unmounts when hidden). */
const REFRESH_MS = 15_000

function age(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))

  if (s < 60) {return `${roman(s)}s ago`}

  if (s < 3600) {return `${roman(Math.round(s / 60))}m ago`}

  return `${roman(Math.round(s / 3600))}h ago`
}

const occupantKey = (occupant: WorkflowOccupant) => occupant.botId ? `bot\0${occupant.botId}` : `agent\0${occupant.slot}\0${occupant.agentId}`

function flatten(node: DelegationNode): DelegationNode[] {
  return [node, ...node.children.flatMap(flatten)]
}

/**
 * The Praetorium: the commander's tent. One window for the chain of command
 * (emperor, Legatus, Adiutors and the grapevines between them), the orders
 * given to it, and the jobs those orders become. Agents run through Rubicon
 * (the shared SPQR bridge daemon).
 */
export function Praetorium({ api = window.spqrDesktop?.bridge }: { api?: BridgeApi } = {}) {
  const t = useBridgeText()
  const layout = useStore($workflowLayout)
  const delegations = useStore($workflowDelegations)
  const botCreateRequested = useStore($bridgeBotCreateRequested)
  const roster = useSpqrRoster(api)
  const tasks = useSpqrTasks(api, roster.slot)
  const status = roster.status
  const agents = roster.agents
  const [error, setError] = useState('')
  const [graphError, setGraphError] = useState('')
  const [target, setTarget] = useState<string>(DELEGATOR_ID)
  const [batchTargets, setBatchTargets] = useState<string[] | null>(null)
  const [task, setTask] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [grant, setGrant] = useState('')
  const [write, setWrite] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const [daemonBusy, setDaemonBusy] = useState(false)
  const [confirmOff, setConfirmOff] = useState(false)
  const [emperor, setEmperor] = useState(loadEmperor)
  const [bots, setBots] = useState<BridgeBot[]>(loadBridgeBots)
  const [botsOpen, setBotsOpen] = useState(false)
  const [botFormOnOpen, setBotFormOnOpen] = useState(false)
  const [open, setOpen] = useState<{ job: StoredJob; view?: BridgeTask; error?: string } | null>(null)
  const [delegationId, setDelegationId] = useState<string | null>(null)
  // The Colosseum room of the signature action that prepared the order, if any.
  const [actionRoom, setActionRoom] = useState<string | null>(null)
  const [emperorLine, setEmperorLine] = useState('')
  const [highlightJobs, setHighlightJobs] = useState(false)
  const jobsRef = useRef<HTMLElement>(null)

  const refresh = useCallback(async () => {
    if (!api) {return}

    try {
      const next = await roster.refetch(true)
      await tasks.refetch(true)
      setError('')
      if (next.status) {setWorkspace(current => current || next.status!.defaultWorkspace || `${next.status!.repo}/workspaces`)}
    } catch (e) {
      setError(bridgeErrorText(e))
    }
  }, [api, roster.refetch, tasks.refetch])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), REFRESH_MS)

    return () => clearInterval(timer)
  }, [refresh])

  useEffect(() => {
    const reload = (event?: Event) => setBots((event as CustomEvent<BridgeBot[]> | undefined)?.detail ?? loadBridgeBots())
    window.addEventListener(BRIDGE_BOTS_EVENT, reload)
    window.addEventListener('storage', reload)

    return () => {
      window.removeEventListener(BRIDGE_BOTS_EVENT, reload)
      window.removeEventListener('storage', reload)
    }
  }, [])

  // Bots follow the slot the window speaks as, when their base agent is in it.
  useEffect(() => {
    if (!roster.slot) {return}
    const known = new Set(agents.map(agent => agent.id))
    setBots(current => {
      const next = current.map(bot => known.has(bot.agentId) && bot.slot !== roster.slot ? { ...bot, slot: roster.slot } : bot)

      if (next.every((bot, index) => bot === current[index])) {return current}
      saveBridgeBots(next)

      return next
    })
  }, [agents, roster.slot])

  // Party's "new bot" button asks for the bot form, possibly before this window mounted.
  useEffect(() => {
    if (!botCreateRequested) {return}
    setBotFormOnOpen(true)
    setBotsOpen(true)
    $bridgeBotCreateRequested.set(false)
  }, [botCreateRequested])

  const ready = Boolean(status?.daemonRunning && status.scriptFound)
  const legatus = layout.positions[DELEGATOR_ID]?.occupant
  const isAvailable = (occupant?: WorkflowOccupant | null) => Boolean(occupant && agents.some(agent => agent.id === occupant.agentId && agent.enabled))

  const problemOf = (occupant?: WorkflowOccupant | null) => {
    const agent = agents.find(item => item.id === occupant?.agentId)

    return agent ? agentProblem(agent) : occupant ? `${occupant.agentId} is not available in Rubicon right now.` : ''
  }

  // Who can take an order: the Legatus and every position it reaches along grapevines.
  const tree = delegationTree(layout, DELEGATOR_ID)
  const reachable = tree ? flatten(tree) : []
  const orderTo = reachable.some(node => node.positionId === target) ? target : reachable[0]?.positionId ?? DELEGATOR_ID
  const toOccupant = layout.positions[orderTo]?.occupant
  const toBot = toOccupant?.botId ? bots.find(bot => bot.id === toOccupant.botId) : undefined
  const preview = batchTargets === null ? delegationTree(layout, orderTo) : null
  const helpers = preview ? flatten(preview).slice(1) : []
  const delegatedTargets = Object.values(layout.vines).filter(vine => vine.fromPositionId === DELEGATOR_ID).map(vine => vine.toPositionId)
  const targetIds = batchTargets ?? [orderTo]
  const orderReady = targetIds.length > 0 && targetIds.every(id => isAvailable(layout.positions[id]?.occupant))
  const currentDelegation = delegations.find(item => item.id === delegationId) ?? null
  const signatureOptions = personaFor(emperor.id)?.signatureOptions ?? []

  useEffect(() => {setWrite(toBot?.defaultAccess === 'write')}, [toBot?.defaultAccess, toBot?.id])

  const occupantChoices = useMemo(() => (positionId: string): OccupantChoice[] => {
    const occupant = layout.positions[positionId]?.occupant
    const choices: OccupantChoice[] = [
      ...agents.map(agent => ({ value: `agent\0${agent.slot}\0${agent.id}`, label: agentChoiceLabel(agent) })),
      ...bots.map(bot => ({ value: `bot\0${bot.id}`, label: `${bot.name} (bot · ${bot.agentId})` }))
    ]

    if (occupant && !choices.some(choice => choice.value === occupantKey(occupant))) {
      choices.push({ value: occupantKey(occupant), label: occupant.botId ? `Missing bot (${occupant.agentId})` : `${occupant.agentId} (offline)` })
    }

    return choices
  }, [agents, bots, layout])

  const assign = (positionId: string, value: string) => {
    const [kind, identity, agentId] = value.split('\0')
    const bot = kind === 'bot' ? bots.find(item => item.id === identity) : undefined
    const occupant: WorkflowOccupant | null = bot
      ? { slot: bot.slot, agentId: bot.agentId, botId: bot.id }
      : kind === 'agent' && identity && agentId ? { slot: identity, agentId } : null

    if (kind === 'bot' && !bot) {return}
    updateWorkflowLayout(current => assignWorkflowOccupant(current, positionId, occupant))
  }

  const saveBots = (next: BridgeBot[]) => {
    setBots(next)
    saveBotsFreeingTiles(next)
  }

  const accessFor = (botId?: string) => write ? 'write' as const : bots.find(item => item.id === botId)?.defaultAccess ?? 'read_only'

  const give = async () => {
    if (!api || !orderReady || !task.trim() || !workspace.trim()) {return}
    setStarting(true)
    setError('')
    const text = task

    try {
      if (batchTargets === null) {
        // One position: the order follows its grapevines and the answer comes back to it.
        const pending = delegateThroughBridge(orderTo, text, {
          api,
          layout,
          workspace,
          emperor,
          bots,
          grantId: grant,
          accessFor,
          workRoom: actionRoom,
          onStarted: setOpen,
          onUpdate: (next: Delegation) => setDelegationId(next.id)
        })
        setTask('')
        setActionRoom(null)
        const finished = await pending

        if (finished.state === 'failed') {setError(finished.error ?? 'The order failed.')}

        return
      }

      // The Hypogeum dispatch: the same order to each chosen position, separately.
      // Workers never get the emperor's persona.
      for (const id of batchTargets) {
        const occupant = layout.positions[id]!.occupant!
        const bot = occupant.botId ? bots.find(item => item.id === occupant.botId) : undefined
        const started = await startSpqrTask(api, {
          agent_id: occupant.agentId,
          task: text.trim(),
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
      setError(bridgeErrorText(e))
      setTask(text)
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
        setTarget(delegatedTargets[0] ?? DELEGATOR_ID)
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
        setBatchTargets(delegatedTargets.filter(id => isAvailable(layout.positions[id]?.occupant)))
        setTask('In the Colosseum Hypogeum (the service tunnels below the arena), work on this task on your own and report your own result. The other vined agents get the same task separately; you do not need to coordinate with them.')
        break
      case 'rest-in-gardens':
        setHighlightJobs(true)
        jobsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
        break
      case 'group-address':
        $everyoneChatDraft.set('Address the Forum: ')
        reveal('everyone')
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
      setOpen(current => (current?.job.task_id === job.task_id ? { job, error: bridgeErrorText(e) } : current))
    }
  }

  const cancel = async (job: StoredJob) => {
    try {
      await cancelSpqrTask(api!, job)
    } catch (e) {
      setError(bridgeErrorText(e))
    }
  }

  const setDaemonEnabled = async (enabled: boolean) => {
    if (!api) {return}
    setConfirmOff(false)
    setDaemonBusy(true)
    setError('')

    try {
      await api.setDaemonEnabled(enabled)
      await roster.refetch(true)
      await tasks.refetch(true)
    } catch (e) {
      setError(bridgeErrorText(e))
      await refresh()
    } finally {
      setDaemonBusy(false)
    }
  }

  if (!api) {return <div className="praetorium">{t('daemonDown')}</div>}

  const openView = open ? tasks.details[spqrTaskKey(open.job.slot, open.job.task_id)] ?? open.view : undefined
  const label = (id: string) => {
    const occupant = layout.positions[id]?.occupant
    const bot = occupant?.botId ? bots.find(item => item.id === occupant.botId) : undefined

    return `${positionTitle(layout, id)} · ${bot?.name ?? occupant?.agentId ?? 'empty'}`
  }
  const orderHint = !legatus
    ? 'Put an agent on the Legatus tile to give orders.'
    : !reachable.length
      ? 'The Legatus has no agent.'
      : batchTargets !== null
        ? `Each chosen Adiutor gets the order separately (${batchTargets.length} chosen).`
        : !isAvailable(toOccupant)
          ? problemOf(toOccupant)
          : helpers.length
            ? `${helpers.map(node => problemOf(node.occupant)).filter(Boolean).map(problem => `${problem} `).join('')}Goes first to ${helpers.map(node => `${positionTitle(layout, node.positionId)} (${node.occupant.agentId})`).join(', ')}; ${toOccupant!.agentId} combines their reports.`
            : `${toOccupant!.agentId} works on it alone.`

  return (
    <div className="praetorium">
      <header className="praetorium-header">
        <div>
          <h1>{t('title')}</h1>
          <p>{t('subtitle')}</p>
        </div>
        {status && status.slots.length + (status.waitingSlots?.length ?? 0) > 1 && (
          <label className="praetorium-slot">
            <span>Speaking as</span>
            <select aria-label="Speaking as" onChange={event => void setSpqrSlot(api, event.target.value)} value={roster.slot}>
              {status.slots.map(slot => <option key={slot} value={slot}>{slot}</option>)}
              {status.waitingSlots?.map(slot => <option disabled key={slot} value={slot}>{slot} (not connected yet)</option>)}
            </select>
          </label>
        )}
        {status && (
          <span className={status.daemonRunning ? 'bridge-pill ok' : 'bridge-pill bad'}>
            {status.daemonRunning ? t('daemonUp') : t('daemonDown')}
          </span>
        )}
        {status && !confirmOff && (
          <Button
            disabled={daemonBusy || (!status.daemonRunning && !status.scriptFound)}
            onClick={() => status.daemonRunning ? setConfirmOff(true) : void setDaemonEnabled(true)}
            size="sm"
            variant="outline"
          >
            {daemonBusy ? (status.daemonRunning ? t('stopping') : t('startingDaemon')) : status.daemonRunning ? t('turnOff') : t('turnOn')}
          </Button>
        )}
        {confirmOff && (
          <div aria-label={t('turnOff')} className="praetorium-confirm" role="alertdialog">
            <p>{t('stopWarning')}</p>
            <Button onClick={() => void setDaemonEnabled(false)} size="sm" variant="destructive">{t('turnOff')}</Button>
            <Button onClick={() => setConfirmOff(false)} size="sm" variant="ghost">{t('keepRunning')}</Button>
          </div>
        )}
      </header>

      {(error || roster.error) && <p className="bridge-error" role="alert">{error || roster.error}</p>}
      {status && !status.scriptFound && <p className="bridge-error">{t('scriptMissing')} <code>{status.repo}</code></p>}
      {status && !status.slots.length && <p className="bridge-error">{t('noSlots')} <code>{status.configDir}</code></p>}
      {ready && !agents.length && !roster.error && <p className="bridge-muted">{t('loading')}</p>}

      <div className="praetorium-body">
        <section aria-label="Chain of command" className="praetorium-chart">
          {graphError && <p className="bridge-error" role="alert">{graphError}</p>}
          <Throne
            active={batchTargets === null ? orderTo : null}
            agents={agents}
            crowned={Boolean(ready && legatus && agents.some(agent => agent.id === legatus.agentId && agent.slot === legatus.slot))}
            emperor={emperor}
            layout={layout}
            occupantChoices={occupantChoices}
            occupantValue={id => {
              const occupant = layout.positions[id]?.occupant
              return occupant ? occupantKey(occupant) : ''
            }}
            onAddVine={(from, to) => {
              setGraphError('')
              const id = createWorkflowVineId()
              updateWorkflowLayout(current => {
                const next = replaceWorkflowVine(current, id, from, to)
                if (next === current) {setGraphError('That vine would create a cycle or connect an invalid position.')}
                return next
              })
            }}
            onAssign={assign}
            onCutVine={id => updateWorkflowLayout(current => unplugWorkflowVine(current, id))}
            onEmperor={id => {
              saveEmperor(id)
              setEmperor(EMPERORS.find(e => e.id === id) ?? EMPERORS[0])
            }}
            onMovePosition={(id, at) => updateWorkflowLayout(current => moveWorkflowPosition(current, id, at))}
            onMoveVine={(id, from, to) => {
              setGraphError('')
              updateWorkflowLayout(current => {
                const next = replaceWorkflowVine(current, id, from, to)
                if (next === current) {setGraphError('That move would create a cycle or connect an invalid position.')}
                return next
              })
            }}
            onRemove={id => updateWorkflowLayout(current => removeWorkflowPosition(current, id))}
            onSelect={id => {setBatchTargets(null); setTarget(id)}}
            onTidy={() => updateWorkflowLayout(tidyWorkflowPositions)}
            text={{ emperor: 'Emperor', ready: t('enabled'), idle: t('disabled'), dragHint: 'Drag from a dot to another tile to connect a grapevine' }}
            toolbar={<>
              <button onClick={() => updateWorkflowLayout(addWorkflowPosition)} type="button">+ Adiutor</button>
              <button aria-expanded={botsOpen} onClick={() => {setBotFormOnOpen(false); setBotsOpen(value => !value)}} type="button">Bots</button>
            </>}
          />
          <p className="praetorium-hint">Pick each tile's agent from its menu. Click a tile's lower dot, then another tile, to connect them (Esc cancels); click a vine to remove it. Click a tile to send it your next order; drag it to move it.</p>
          {botsOpen && <BotsDrawer agents={agents} bots={bots} key={String(botFormOnOpen)} onChange={saveBots} slot={roster.slot} startOpen={botFormOnOpen} />}
        </section>

        <aside className="praetorium-side">
          <section aria-label={t('orders')} className="bridge-panel praetorium-orders">
            <h2>{t('orders')}</h2>
            {signatureOptions.length > 0 && (
              <div aria-label={`${emperor.name} suggests`} className="praetorium-offers" role="group">
                <span>{emperor.name} suggests</span>
                {signatureOptions.map((option, index) => (
                  <Tip key={`${option.label}:${index}`} label={option.offer}>
                    <Button onClick={() => chooseSignature(option)} size="sm" variant="outline">{option.label}</Button>
                  </Tip>
                ))}
              </div>
            )}
            {emperorLine && <p aria-live="polite" className="bridge-emperor-line">{emperorLine}</p>}
            {batchTargets === null ? (
              <label>
                {t('orderTo')}
                <select aria-label={t('orderTo')} disabled={!reachable.length} onChange={event => setTarget(event.target.value)} value={orderTo}>
                  {!reachable.length && <option value={DELEGATOR_ID}>Legatus · empty</option>}
                  {reachable.map(node => <option key={node.positionId} value={node.positionId}>{label(node.positionId)}</option>)}
                </select>
              </label>
            ) : (
              <fieldset className="bridge-dispatch-targets">
                <legend>Adiutors under the Legatus</legend>
                {delegatedTargets.map(id => (
                  <label key={id}>
                    <input
                      checked={batchTargets.includes(id)}
                      disabled={!isAvailable(layout.positions[id]?.occupant)}
                      onChange={() => setBatchTargets(current => current?.includes(id) ? current.filter(item => item !== id) : [...(current ?? []), id])}
                      type="checkbox"
                    />
                    {label(id)}{isAvailable(layout.positions[id]?.occupant) ? '' : ' · unavailable'}
                  </label>
                ))}
                <Button onClick={() => setBatchTargets(null)} size="sm" variant="ghost">Back to one order</Button>
              </fieldset>
            )}
            <label>
              {t('order')}
              <Textarea aria-label={t('order')} onChange={e => setTask(e.target.value)} placeholder={t('orderPlaceholder')} rows={4} value={task} />
            </label>
            <p className="bridge-muted">{orderHint}</p>
            <button aria-expanded={moreOpen} className="praetorium-more" onClick={() => setMoreOpen(value => !value)} type="button">
              {moreOpen ? '▾' : '▸'} {t('more')}
            </button>
            {moreOpen && (
              <div className="praetorium-more-fields">
                <label>{t('workspace')}<Input onChange={e => setWorkspace(e.target.value)} value={workspace} /></label>
                <label>{t('grant')}<Input maxLength={32} onChange={e => setGrant(e.target.value)} value={grant} /></label>
                <label className="bridge-check">
                  <input checked={write} onChange={e => setWrite(e.target.checked)} type="checkbox" />
                  {t('write')}
                </label>
              </div>
            )}
            <Button disabled={starting || !orderReady || !task.trim() || !workspace.trim()} onClick={() => void give()}>
              {starting ? t('starting') : batchTargets !== null ? `Send ${batchTargets.length} separate orders` : t('start')}
            </Button>
          </section>

          {currentDelegation && <DelegationPanel delegation={currentDelegation} />}

          <section aria-label={t('jobs')} className="bridge-panel bridge-jobs" data-emperor-focus={highlightJobs || undefined} ref={jobsRef}>
            <h2>{t('jobs')}</h2>
            {tasks.listError && <p className="bridge-error" role="alert">{tasks.listError}</p>}
            {!tasks.jobs.length && !tasks.listError && !roster.error && <p className="bridge-muted">{t('noJobs')}</p>}
            <ul>
              {tasks.jobs.map(job => (
                <li data-emperor-focus={highlightJobs && !job.terminal || undefined} key={`${job.slot}:${job.task_id}`}>
                  <button className="bridge-job" onClick={() => void show(job)} type="button">
                    <span className={`bridge-state s-${job.state}`}>{job.state}</span>
                    <span className="bridge-route">{job.agent_id}</span>
                    <span className="bridge-task" data-spqr-arabic="">{startedOutsideDesktop(job) ? OUTSIDE_JOB_LABEL : job.task}</span>
                    <span className="bridge-muted">{age(job.created_at)}</span>
                  </button>
                  {!job.terminal && <Button onClick={() => void cancel(job)} size="sm" variant="ghost">{t('cancel')}</Button>}
                </li>
              ))}
            </ul>
          </section>

          {open && (
            <section aria-label={t('result')} className="bridge-panel bridge-detail">
              <header>
                <h2>{open.job.agent_id} · {openView?.state ?? open.job.state}</h2>
                <Button onClick={() => setOpen(null)} size="sm" variant="ghost">{t('close')}</Button>
              </header>
              {open.error && <p className="bridge-error">{open.error}</p>}
              {openView?.error && <><h3>{t('error')}</h3><pre>{jobRefusalText(openView.error)}</pre></>}
              {/* Plain text on purpose: agent output is untrusted and never rendered as markup. */}
              {openView?.result_text && <><h3>{t('result')}</h3><pre>{openView.result_text}</pre></>}
              {openView?.stderr_tail && <><h3>{t('stderr')}</h3><pre>{openView.stderr_tail}</pre></>}
            </section>
          )}
        </aside>
      </div>
    </div>
  )
}
