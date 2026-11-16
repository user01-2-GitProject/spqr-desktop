// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $hiddenSpqrWindows } from '@/components/pane-shell/tree/store'
import { LAYOUT_KEYS } from '@/lib/layout-persistence'
import { $spqrLaunchSplashOpen } from '@/store/spqr-launch-splash'
import { stubMenuDomApis } from '@/test/jsdom'

import type { ActionResult, SetupApi, SetupStatus } from '../setup-api'
import { createWorkflowLayout } from '../workflow/layout'
import { $workflowLayout } from '../workflow/store'
import { FIRST_RUN_HIDDEN_WINDOWS, SpqrOnboarding } from './SpqrOnboarding'
import { SpqrSetupSettings } from './SpqrSetupSettings'
import { $spqrOnboardingForced, $spqrOnboardingOpen } from './store'

const status = (overrides: Partial<SetupStatus> = {}): SetupStatus => ({
  onboarded: false,
  firstRun: true,
  bridge: {
    repo: null,
    suggestedRepo: '/home/jimmy/Projects/SPQR/bridge',
    repoState: 'action',
    venv: 'action',
    config: 'action',
    registry: 'action',
    uv: true,
    service: 'missing'
  },
  agents: [{ id: 'codex', cliFound: true }, { id: 'missing', cliFound: false }],
  slots: [],
  slotAgents: {},
  library: { path: null, suggestedPath: '/home/jimmy/Library of Alexandria', state: 'action', noteCount: 0 },
  ...overrides
})

function setupApi(initial: SetupStatus) {
  const ok = (next = initial): ActionResult => ({ ok: true, status: next })

  return {
    status: vi.fn(async () => initial),
    chooseFolder: vi.fn(async () => null),
    setBridgeRepo: vi.fn(async () => ok()),
    installBridge: vi.fn(async () => ok()),
    createBridgeConfig: vi.fn(async () => ok()),
    installService: vi.fn(async () => ok()),
    startService: vi.fn(async () => ok()),
    connectSlot: vi.fn(async () => ok()),
    setLibraryPath: vi.fn(async () => ok()),
    complete: vi.fn(async () => ({ ...initial, onboarded: true })),
    reset: vi.fn(async () => ({ ...initial, onboarded: false }))
  } satisfies SetupApi
}

beforeEach(() => {
  localStorage.clear()
  stubMenuDomApis()
  $spqrLaunchSplashOpen.set(false)
  $spqrOnboardingOpen.set(true)
  $spqrOnboardingForced.set(false)
  $workflowLayout.set(createWorkflowLayout())
  $hiddenSpqrWindows.set(new Set())
})

afterEach(() => {
  cleanup()
  window.spqrDesktop = undefined
  $spqrLaunchSplashOpen.set(false)
  $spqrOnboardingOpen.set(false)
  $spqrOnboardingForced.set(false)
  vi.restoreAllMocks()
})

function install(api: SetupApi) {
  window.spqrDesktop = { identity: 'spqr', setup: api } as unknown as Window['spqrDesktop']
}

describe('SPQR first-launch onboarding', () => {
  it('waits for the launch splash, then opens a labelled modal at Welcome', async () => {
    install(setupApi(status()))
    $spqrLaunchSplashOpen.set(true)
    render(<SpqrOnboarding />)

    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => $spqrLaunchSplashOpen.set(false))

    const dialog = await screen.findByRole('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(screen.getByRole('heading', { name: 'Welcome' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Begin' })).toBeTruthy()
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
  })

  it('releases the gate when the optional setup API is absent', async () => {
    window.spqrDesktop = { identity: 'spqr' } as unknown as Window['spqrDesktop']

    render(<SpqrOnboarding />)

    await waitFor(() => expect($spqrOnboardingOpen.get()).toBe(false))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('silently completes an existing working installation', async () => {
    const current = status({
      bridge: { ...status().bridge, service: 'active' },
      slots: ['caesar']
    })
    const api = setupApi(current)
    install(api)
    localStorage.setItem(LAYOUT_KEYS.tree, '{}')

    render(<SpqrOnboarding />)

    await waitFor(() => expect(api.complete).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect($spqrOnboardingOpen.get()).toBe(false)
  })

  it('an interrupted rerun (settings already saved) reopens instead of completing silently', async () => {
    const api = setupApi(status({
      firstRun: false,
      bridge: { ...status().bridge, service: 'active' },
      slots: ['caesar']
    }))
    install(api)
    localStorage.setItem(LAYOUT_KEYS.tree, '{}')

    render(<SpqrOnboarding />)

    expect(await screen.findByRole('heading', { name: 'Welcome' })).toBeTruthy()
    expect(api.complete).not.toHaveBeenCalled()
  })

  it('a Brain slot that may task no agent cannot be confirmed', async () => {
    const ready = status({
      bridge: { ...status().bridge, repo: '/bridge', suggestedRepo: null, repoState: 'ok', venv: 'ok', config: 'ok', registry: 'ok', service: 'active' },
      slots: ['empty'],
      slotAgents: { empty: [] }
    })
    install(setupApi(ready))
    render(<SpqrOnboarding />)

    fireEvent.click(await screen.findByRole('button', { name: 'Begin' }))
    for (let i = 0; i < 4; i++) {fireEvent.click(screen.getByRole('button', { name: 'Next' }))}

    expect(screen.getByText(/may not task any agent yet/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows an action error and its collapsible technical log', async () => {
    const initial = status()
    const api = setupApi(initial)
    api.setBridgeRepo = vi.fn(async () => ({ ok: false, error: 'That is not the Bridge folder.', log: 'scripts/spqr-v2 missing', status: initial }))
    install(api)
    render(<SpqrOnboarding />)

    fireEvent.click(await screen.findByRole('button', { name: 'Begin' }))
    fireEvent.click(screen.getByRole('button', { name: /Use \/home\/jimmy\/Projects\/SPQR\/bridge/ }))

    expect((await screen.findByRole('alert')).textContent).toContain('That is not the Bridge folder.')
    expect(screen.getByText('Technical log').closest('details')?.hasAttribute('open')).toBe(false)
    expect(api.setBridgeRepo).toHaveBeenCalledWith('/home/jimmy/Projects/SPQR/bridge')
  })

  it('connects the selected agents and assigns the chosen Brain to the delegator', async () => {
    const ready = status({
      bridge: {
        ...status().bridge,
        repo: '/bridge',
        suggestedRepo: null,
        repoState: 'ok',
        venv: 'ok',
        config: 'ok',
        registry: 'ok',
        service: 'active'
      },
      slots: ['spqr-desktop'],
      slotAgents: { 'spqr-desktop': ['omp', 'codex'] },
      library: { path: '/library', suggestedPath: null, state: 'ok', noteCount: 2 }
    })
    const api = setupApi(ready)
    install(api)
    render(<SpqrOnboarding />)

    fireEvent.click(await screen.findByRole('button', { name: 'Begin' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Connect SPQR' }))

    await waitFor(() => expect(api.connectSlot).toHaveBeenCalledWith({ name: 'spqr-desktop', agents: ['codex'] }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    // The Brain agent comes from what the chosen slot may task, not the connect step's ticks.
    const brainAgent = screen.getByRole('combobox', { name: 'Brain agent' }) as HTMLSelectElement
    expect([...brainAgent.options].map(option => option.value)).toEqual(['omp', 'codex'])
    fireEvent.change(brainAgent, { target: { value: 'codex' } })
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect($workflowLayout.get().sourceSlotHint).toBe('spqr-desktop')
    expect($workflowLayout.get().positions.delegator.occupant).toEqual({
      agentId: 'codex',
      slot: 'spqr-desktop'
    })
  })

  it('Skip for now completes setup and releases the window gate', async () => {
    const api = setupApi(status())
    install(api)
    render(<SpqrOnboarding />)

    fireEvent.click(await screen.findByRole('button', { name: 'Skip for now' }))

    await waitFor(() => expect(api.complete).toHaveBeenCalledTimes(1))
    expect($spqrOnboardingOpen.get()).toBe(false)
  })

  it('a first run ends on the clean layout: the Bridge and Graph overlays start hidden', async () => {
    const api = setupApi(status())
    install(api)
    render(<SpqrOnboarding />)

    fireEvent.click(await screen.findByRole('button', { name: 'Skip for now' }))

    await waitFor(() => expect($spqrOnboardingOpen.get()).toBe(false))
    expect([...$hiddenSpqrWindows.get()].sort()).toEqual([...FIRST_RUN_HIDDEN_WINDOWS].sort())
  })

  it('a rerun from Settings leaves the user\'s windows alone', async () => {
    const api = setupApi(status({ firstRun: false }))
    install(api)
    $spqrOnboardingForced.set(true)
    render(<SpqrOnboarding />)

    fireEvent.click(await screen.findByRole('button', { name: 'Skip for now' }))

    await waitFor(() => expect($spqrOnboardingOpen.get()).toBe(false))
    expect($hiddenSpqrWindows.get().size).toBe(0)
  })

  it('can be opened again from Settings without the existing-install migration closing it', async () => {
    const api = setupApi(status({
      bridge: { ...status().bridge, service: 'active' },
      slots: ['spqr-desktop']
    }))
    install(api)
    localStorage.setItem(LAYOUT_KEYS.tree, '{}')
    $spqrOnboardingOpen.set(false)
    render(<><SpqrSetupSettings /><SpqrOnboarding /></>)

    fireEvent.click(screen.getByRole('button', { name: 'Run SPQR setup again' }))

    await waitFor(() => expect(api.reset).toHaveBeenCalledTimes(1))
    expect($spqrOnboardingOpen.get()).toBe(true)
    expect($spqrOnboardingForced.get()).toBe(true)
    expect(await screen.findByRole('heading', { name: 'Welcome' })).toBeTruthy()
    expect(api.complete).not.toHaveBeenCalled()
  })
})
