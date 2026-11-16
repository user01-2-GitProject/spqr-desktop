import './onboarding.css'

import { Button } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { setSpqrWindowHidden } from '@/components/pane-shell/tree/store'
import { DialogPortalContainerContext } from '@/components/ui/dialog-portal-context'
import { LAYOUT_KEYS } from '@/lib/layout-persistence'
import { $spqrLaunchSplashOpen, isSpqrProduct } from '@/store/spqr-launch-splash'

import { loadEmperor, saveEmperor } from '../bridge/emperors'
import type { ActionResult, SetupApi, SetupStatus } from '../setup-api'
import { setSpqrSlot } from '../bridge/roster'
import { assignWorkflowOccupant } from '../workflow/layout'
import { $workflowLayout, updateWorkflowLayout } from '../workflow/store'
import { SpqrOnboardingStep, STEP_TITLES } from './SpqrOnboardingSteps'
import { $spqrOnboardingForced, $spqrOnboardingOpen, closeSpqrOnboarding } from './store'

/** A working install from before setup existed: never interrupt it. Only on a
 *  genuine first run — after `reset()` (Settings → Run SPQR setup again) the
 *  settings file exists, so an interrupted rerun reopens instead of completing. */
/** Overlay windows that would otherwise cover the first-run layout. */
export const FIRST_RUN_HIDDEN_WINDOWS = ['spqr:bridge', 'spqr:spqr:graph'] as const

function existingInstall(status: SetupStatus): boolean {
  return status.firstRun
    && !status.onboarded
    && status.bridge.service === 'active'
    && status.slots.length > 0
    && Boolean(localStorage.getItem(LAYOUT_KEYS.tree))
}

export function SpqrOnboarding() {
  const splashOpen = useStore($spqrLaunchSplashOpen)
  const open = useStore($spqrOnboardingOpen)
  const forced = useStore($spqrOnboardingForced)
  const [contentNode, setContentNode] = useState<HTMLDivElement | null>(null)
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [log, setLog] = useState('')
  const [slotName, setSlotName] = useState('spqr-desktop')
  const [checkedAgents, setCheckedAgents] = useState<Set<string>>(new Set())
  const [brain, setBrain] = useState('')
  const [brainAgent, setBrainAgent] = useState('')
  const [emperor, setEmperor] = useState(() => loadEmperor().id)
  const api = window.spqrDesktop?.setup

  const loadStatus = useCallback(async (setup: SetupApi) => {
    setBusy(true)
    setError('')
    setLog('')
    setStatus(null)
    setStep(0)

    try {
      const next = await setup.status()

      if (!forced && existingInstall(next)) {
        await setup.complete()
        closeSpqrOnboarding()
        return
      }

      if (next.onboarded) {
        closeSpqrOnboarding()
        return
      }

      setStatus(next)
      setCheckedAgents(new Set(next.agents.filter(agent => agent.cliFound).map(agent => agent.id)))
      setBrain($workflowLayout.get().sourceSlotHint ?? next.slots[0] ?? '')
      setStep(0)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }, [forced])

  useEffect(() => {
    if (!open || splashOpen) {return}

    if (!isSpqrProduct() || !api) {
      closeSpqrOnboarding()
      return
    }

    void loadStatus(api)
  }, [api, loadStatus, open, splashOpen])

  const run = async (action: () => Promise<ActionResult>) => {
    setBusy(true)
    setError('')
    setLog('')

    try {
      const result = await action()

      setStatus(result.status)
      if (!result.ok) {
        setError(result.error)
        setLog(result.log ?? '')
      }
      return result.ok
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      return false
    } finally {
      setBusy(false)
    }
  }

  const complete = async () => {
    if (!api) {return}
    setBusy(true)
    setError('')

    try {
      await api.complete()

      // A brand-new user lands on the clean tiled arrangement, not under the
      // Bridge and Graph overlays. Both stay one titlebar click away, and the
      // hide is remembered like any other. Reruns leave the user's windows alone.
      if (status?.firstRun && !forced) {
        FIRST_RUN_HIDDEN_WINDOWS.forEach(id => setSpqrWindowHidden(id, true))
      }

      closeSpqrOnboarding()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  const canNext = useMemo(() => {
    if (!status) {return false}
    if (step === 1) {return status.bridge.repoState === 'ok'}
    if (step === 2) {
      return status.bridge.venv === 'ok'
        && status.bridge.config === 'ok'
        && status.bridge.registry === 'ok'
    }
    if (step === 3) {return status.bridge.service === 'active'}
    if (step === 4) {return status.slots.length > 0}
    if (step === 5) {return Boolean(brain && brainAgent && emperor && (status.slotAgents[brain] ?? []).includes(brainAgent))}
    if (step === 6) {return status.library.state === 'ok'}
    return true
  }, [brain, checkedAgents, emperor, status, step])

  // The Brain agent must be one the chosen slot may task: default to the
  // current Imperator's agent when it is allowed, else the slot's first agent.
  useEffect(() => {
    const allowed = status?.slotAgents[brain] ?? []

    if (!allowed.includes(brainAgent)) {
      const current = $workflowLayout.get().positions.delegator?.occupant

      setBrainAgent(current && current.slot === brain && allowed.includes(current.agentId) ? current.agentId : allowed[0] ?? '')
    }
  }, [brain, brainAgent, status])

  const next = () => {
    if (step === 5) {
      updateWorkflowLayout(current => assignWorkflowOccupant(
        { ...current, sourceSlotHint: brain },
        'delegator',
        { slot: brain, agentId: brainAgent }
      ))
      void setSpqrSlot(window.spqrDesktop?.bridge, brain)
      saveEmperor(emperor)
    }
    setStep(current => Math.min(7, current + 1))
  }

  if (!open || splashOpen || !api) {return null}
  const title = status ? STEP_TITLES[step] : error ? 'Setup unavailable' : 'Inspecting this workshop'

  return (
    <DialogPrimitive.Root open>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby="spqr-onboarding-description"
          aria-modal="true"
          asChild
          onEscapeKeyDown={event => event.preventDefault()}
          ref={setContentNode}
        >
          <div
            className="spqr-onboarding-field fixed inset-0 z-(--z-setup) grid place-items-center p-6"
            data-glass-opaque=""
            data-spqr-onboarding=""
          >
            <DialogPortalContainerContext.Provider value={contentNode}>
              <main className="spqr-onboarding-card flex min-h-0 flex-col overflow-hidden rounded-2xl">
                <header className="border-b border-black/10 px-6 py-5">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <span className="spqr-onboarding-mark text-sm font-bold uppercase text-[#7a1d27]">SPQR</span>
                    <span className="text-xs uppercase tracking-[0.2em] opacity-60">Setup {step + 1} of 8</span>
                  </div>
                  <div className="spqr-onboarding-steps" aria-hidden>
                    {STEP_TITLES.map((name, index) => (
                      <span
                        data-complete={index < step || undefined}
                        data-current={index === step || undefined}
                        key={name}
                      />
                    ))}
                  </div>
                </header>
                <section className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
                  <DialogPrimitive.Title aria-live="polite" className="mb-2 text-2xl font-semibold">{title}</DialogPrimitive.Title>
                  <DialogPrimitive.Description className="mb-5 opacity-70" id="spqr-onboarding-description">
                    Connect SPQR to local agents and your own Library of Alexandria.
                  </DialogPrimitive.Description>
                  {status && (
                    <fieldset className="min-w-0 border-0 p-0" disabled={busy}>
                      <SpqrOnboardingStep
                        api={api}
                        brain={brain}
                        brainAgent={brainAgent}
                        checkedAgents={checkedAgents}
                        emperor={emperor}
                        run={run}
                        setBrain={setBrain}
                        setBrainAgent={setBrainAgent}
                        setCheckedAgents={setCheckedAgents}
                        setEmperor={setEmperor}
                        setSlotName={setSlotName}
                        slotName={slotName}
                        status={status}
                        step={step}
                      />
                    </fieldset>
                  )}
                  {!status && !error && <p role="status">Checking the Bridge, connected agents, and Library…</p>}
                  {error && (
                    <div className="mt-5 rounded-lg border border-red-900/25 bg-red-900/8 p-3 text-sm text-red-900" role="alert">
                      <strong>{error}</strong>
                      {log && <details className="mt-2"><summary>Technical log</summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap">{log}</pre></details>}
                    </div>
                  )}
                </section>
                <footer className="flex flex-wrap items-center gap-2 border-t border-black/10 px-6 py-4">
                  <Button disabled={busy || step === 0} onClick={() => setStep(current => Math.max(0, current - 1))} type="button" variant="ghost">Back</Button>
                  <Button disabled={busy} onClick={() => void complete()} type="button" variant="ghost">Skip for now</Button>
                  {!status && error && <Button disabled={busy} onClick={() => void loadStatus(api)} type="button" variant="outline">Try again</Button>}
                  <span className="flex-1" />
                  {status && step < 7 && (
                    <Button disabled={busy || (step > 0 && !canNext)} onClick={next} type="button">
                      {step === 0 ? 'Begin' : 'Next'}
                    </Button>
                  )}
                  {status && step === 7 && <Button disabled={busy} onClick={() => void complete()} type="button">Enter SPQR</Button>}
                </footer>
              </main>
            </DialogPortalContainerContext.Provider>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
