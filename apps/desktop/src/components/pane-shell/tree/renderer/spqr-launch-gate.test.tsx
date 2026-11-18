import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { registry } from '@/contrib/registry'
import { $spqrOnboardingOpen } from '@/plugins/spqr/onboarding/store'
import { $spqrLaunchSplashOpen } from '@/store/spqr-launch-splash'
import { stubMenuDomApis } from '@/test/jsdom'

import { group } from '../model'
import { $hiddenTreePanes, $layoutTree } from '../store'

import { LayoutTreeRoot } from '.'

const disposers: (() => void)[] = []

function registerPane(id: string) {
  disposers.push(
    registry.register({
      area: 'panes',
      id,
      title: id,
      data: { lifecycleKeepAlive: true },
      render: () => <div data-probe={id} />
    })
  )
}

const floatingWindow = (id: string) => document.querySelector(`[data-floating-pane="${id}"]`)

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    }
  )
  stubMenuDomApis()
  vi.stubGlobal('CSS', { ...globalThis.CSS, escape: (value: string) => value })
  $hiddenTreePanes.set(new Set())
  $spqrOnboardingOpen.set(false)
  window.spqrDesktop = { identity: 'spqr' } as unknown as Window['spqrDesktop']
})

afterEach(() => {
  cleanup()
  disposers.splice(0).forEach(dispose => dispose())
  $layoutTree.set(null)
  $spqrLaunchSplashOpen.set(false)
  $spqrOnboardingOpen.set(false)
  window.spqrDesktop = undefined
  vi.unstubAllGlobals()
})

it('keeps floating windows out of the DOM until SPQR onboarding closes', () => {
  registerPane('live')
  $spqrLaunchSplashOpen.set(false)
  $spqrOnboardingOpen.set(true)
  act(() => $layoutTree.set(group(['live'], { id: 'main' })))

  render(<LayoutTreeRoot />)

  expect(floatingWindow('live')).toBeNull()

  act(() => $spqrOnboardingOpen.set(false))

  expect(floatingWindow('live')).not.toBeNull()
})

// The launch has no windows visible rather than windows hidden behind a
// picture: while the splash holds, the floating windows are not in the DOM at
// all, and the layout tree is what enforces it.
it('mounts the floating windows only after the launch splash has faded', () => {
  registerPane('live')
  $spqrLaunchSplashOpen.set(true)
  act(() => $layoutTree.set(group(['live'], { id: 'main' })))

  render(<LayoutTreeRoot />)

  expect(floatingWindow('live')).toBeNull()

  act(() => $spqrLaunchSplashOpen.set(false))

  expect(floatingWindow('live')).not.toBeNull()
})
