import { Button } from '@hermes/plugin-sdk'

import { EMPERORS } from '../bridge/emperors'
import type { ActionResult, SetupApi, SetupStatus, StepState } from '../setup-api'

export const STEP_TITLES = [
  'Welcome',
  'Bridge folder',
  'Install the Bridge',
  'Start the Bridge',
  'Connect agents',
  'Brain & emperor',
  'Library of Alexandria',
  'Done'
]

function StatusRow({ label, message, state }: { label: string; message?: string; state: StepState | 'unknown' }) {
  const icon = state === 'ok' ? '✓' : state === 'error' ? '!' : state === 'action' ? '→' : '·'
  const spoken = state === 'ok' ? 'Complete' : state === 'error' ? 'Error' : state === 'action' ? 'Needs action' : 'Unknown'

  return (
    <div className="spqr-onboarding-status" data-state={state}>
      <span aria-hidden>{icon}</span>
      <span>
        <span className="sr-only">{spoken}: </span>
        <strong>{label}</strong>
        {message && <small className="block opacity-70">{message}</small>}
      </span>
    </div>
  )
}

function Welcome() {
  return (
    <div className="grid gap-4 text-[0.95rem] leading-relaxed">
      <p>SPQR is a workshop for directing independent AI agents without making any one provider the centre of it.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <p><strong>The Bridge</strong><br />Directs connected agents.</p>
        <p><strong>The Colosseum</strong><br />Shows their real work as it happens.</p>
        <p><strong>The Forum</strong><br />Brings the group into one conversation.</p>
        <p><strong>The Library</strong><br />Keeps shared memory in your own folder.</p>
      </div>
    </div>
  )
}

interface Props {
  api: SetupApi
  brain: string
  brainAgent: string
  checkedAgents: Set<string>
  emperor: string
  run: (action: () => Promise<ActionResult>) => Promise<boolean>
  setBrain: (value: string) => void
  setBrainAgent: (value: string) => void
  setCheckedAgents: (value: Set<string>) => void
  setEmperor: (value: string) => void
  setSlotName: (value: string) => void
  slotName: string
  status: SetupStatus
  step: number
}

export function SpqrOnboardingStep({
  api,
  brain,
  brainAgent,
  checkedAgents,
  emperor,
  run,
  setBrain,
  setBrainAgent,
  setCheckedAgents,
  setEmperor,
  setSlotName,
  slotName,
  status,
  step
}: Props) {
  const choose = async (kind: 'bridge' | 'library') => {
    await run(async () => {
      const path = await api.chooseFolder(kind)

      if (!path) {return { ok: true, status }}
      return kind === 'bridge' ? api.setBridgeRepo(path) : api.setLibraryPath(path)
    })
  }

  if (step === 0) {return <Welcome />}

  if (step === 1) {
    return (
      <div>
        <StatusRow
          label="Bridge repository"
          message={status.bridge.repoMessage ?? status.bridge.repo ?? 'Choose the folder containing scripts/spqr-v2.'}
          state={status.bridge.repoState}
        />
        <div className="mt-4 flex flex-wrap gap-2">
          {status.bridge.suggestedRepo && (
            <Button onClick={() => void run(() => api.setBridgeRepo(status.bridge.suggestedRepo!))} type="button">
              Use {status.bridge.suggestedRepo}
            </Button>
          )}
          <Button onClick={() => void choose('bridge')} type="button" variant="outline">Browse…</Button>
        </div>
      </div>
    )
  }

  if (step === 2) {
    return (
      <div>
        <StatusRow
          label="Python environment"
          message={status.bridge.uv ? undefined : 'uv is not installed. Install it from astral.sh/uv, then return here.'}
          state={status.bridge.venv}
        />
        <StatusRow label="Bridge configuration" state={status.bridge.config} />
        <StatusRow label="SPQR registry" state={status.bridge.registry} />
        <div className="mt-4 flex flex-wrap gap-2">
          {status.bridge.venv !== 'ok' && (
            <Button disabled={!status.bridge.uv} onClick={() => void run(api.installBridge)} type="button">
              Install Bridge
            </Button>
          )}
          {(status.bridge.config !== 'ok' || status.bridge.registry !== 'ok') && (
            <Button onClick={() => void run(api.createBridgeConfig)} type="button" variant="outline">
              Create configuration
            </Button>
          )}
        </div>
      </div>
    )
  }

  if (step === 3) {
    const state = status.bridge.service === 'active'
      ? 'ok'
      : status.bridge.service === 'unknown'
        ? 'unknown'
        : 'action'

    return (
      <div>
        <StatusRow label="spqr-bridge.service" message={status.bridge.serviceMessage} state={state} />
        <div className="mt-4">
          {status.bridge.service === 'missing' && <Button onClick={() => void run(api.installService)} type="button">Install service</Button>}
          {status.bridge.service === 'inactive' && <Button onClick={() => void run(api.startService)} type="button">Start Bridge</Button>}
        </div>
      </div>
    )
  }

  if (step === 4) {
    return (
      <div className="grid gap-4">
        <div className="grid gap-2 sm:grid-cols-2">
          {status.agents.map(agent => (
            <label className="flex items-center gap-2" key={agent.id}>
              <input
                checked={checkedAgents.has(agent.id)}
                disabled={!agent.cliFound}
                onChange={event => {
                  const next = new Set(checkedAgents)

                  if (event.target.checked) {next.add(agent.id)} else {next.delete(agent.id)}
                  setCheckedAgents(next)
                }}
                type="checkbox"
              />
              <span>{agent.id} <small className="opacity-65">{agent.cliFound ? 'CLI found' : 'CLI missing'}</small></span>
            </label>
          ))}
        </div>
        <label className="grid gap-1">
          <span>SPQR slot name</span>
          <input className="rounded-md border bg-white/65 px-3 py-2" onChange={event => setSlotName(event.target.value)} value={slotName} />
        </label>
        <Button
          className="w-fit"
          disabled={!slotName.trim() || checkedAgents.size === 0}
          onClick={() => void run(() => api.connectSlot({ name: slotName.trim(), agents: [...checkedAgents] }))}
          type="button"
        >
          Connect SPQR
        </Button>
        {status.slots.length > 0 && <p className="text-sm opacity-70">Connected slots: {status.slots.join(', ')}</p>}
      </div>
    )
  }

  if (step === 5) {
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1">
          <span>Brain slot</span>
          <select className="rounded-md border bg-white/65 px-3 py-2" onChange={event => setBrain(event.target.value)} value={brain}>
            {status.slots.map(slot => <option key={slot}>{slot}</option>)}
          </select>
        </label>
        <label className="grid gap-1">
          <span>Brain agent</span>
          <select
            className="rounded-md border bg-white/65 px-3 py-2"
            disabled={!(status.slotAgents[brain] ?? []).length}
            onChange={event => setBrainAgent(event.target.value)}
            value={brainAgent}
          >
            {(status.slotAgents[brain] ?? []).map(agent => <option key={agent}>{agent}</option>)}
          </select>
          {brain && !(status.slotAgents[brain] ?? []).length && (
            <span className="text-sm opacity-70">This slot may not task any agent yet. Choose another slot or add agents to it in the Bridge registry.</span>
          )}
        </label>
        <label className="grid gap-1 sm:col-span-2">
          <span>Emperor persona</span>
          <select className="rounded-md border bg-white/65 px-3 py-2" onChange={event => setEmperor(event.target.value)} value={emperor}>
            {EMPERORS.map(option => <option key={option.id} value={option.id}>{option.name} · {option.title}</option>)}
          </select>
        </label>
      </div>
    )
  }

  if (step === 6) {
    return (
      <div>
        <StatusRow
          label="Library folder"
          message={status.library.message ?? status.library.path ?? 'Choose the folder containing your Markdown notes.'}
          state={status.library.state}
        />
        {status.library.state === 'ok' && <p className="mt-3 text-sm">{status.library.noteCount} Markdown notes found. SPQR only reads them.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {status.library.suggestedPath && (
            <Button onClick={() => void run(() => api.setLibraryPath(status.library.suggestedPath!))} type="button">
              Use this folder
            </Button>
          )}
          <Button onClick={() => void choose('library')} type="button" variant="outline">Browse…</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="grid gap-3 text-center">
      <div className="spqr-onboarding-mark text-5xl text-[#7a1d27]">SPQR</div>
      <p>The Bridge is connected and the Library is ready. Enter the workshop.</p>
    </div>
  )
}
