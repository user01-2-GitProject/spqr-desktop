import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $desktopBoot } from '@/store/boot'
import { $introView } from '@/store/onboarding-intro'
import { $onboardingDecided } from '@/store/onboarding-presence'
import { setGatewayState } from '@/store/session'
import { $spqrLaunchSplashOpen, isSpqrLaunchSplashHost } from '@/store/spqr-launch-splash'

import {
  SPQR_SPLASH_FADE_IN_MS,
  SPQR_SPLASH_FIELD_OUT_MS,
  SPQR_SPLASH_MIN_HOLD_MS,
  SPQR_SPLASH_REDUCED_HOLD_MS,
  SPQR_SPLASH_REVEAL_FALLBACK_MS,
  SPQR_SPLASH_WORD_OUT_MS,
  SpqrLaunchSplash
} from './spqr-launch-splash'

const MINIMUM_HOLD = SPQR_SPLASH_FADE_IN_MS + SPQR_SPLASH_MIN_HOLD_MS
const playVideo = vi.fn(() => Promise.resolve())

const bootState = (error: string | null = null) => ({
  error,
  fakeMode: false,
  message: 'ready',
  phase: 'renderer.ready',
  progress: 100,
  running: false,
  timestamp: Date.now(),
  visible: false
})

const splash = () => document.querySelector<HTMLElement>('[data-spqr-launch-splash]')
const splashPhase = () => splash()?.getAttribute('data-phase') ?? null
const step = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms)
  })

beforeEach(() => {
  vi.useFakeTimers()
  playVideo.mockClear()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(playVideo)
  window.matchMedia = vi.fn().mockReturnValue({
    addEventListener: vi.fn(),
    matches: false,
    removeEventListener: vi.fn()
  }) as unknown as typeof window.matchMedia
  window.spqrDesktop = { identity: 'spqr' } as unknown as Window['spqrDesktop']
  window.hermesDesktop = {
    deepLinkSchemes: ['spqr'],
    isWindowVisible: () => true,
    onWindowStateChanged: () => () => undefined
  } as unknown as Window['hermesDesktop']

  setGatewayState('open')
  $onboardingDecided.set(true)
  $introView.set('off')
  $desktopBoot.set(bootState())
  $spqrLaunchSplashOpen.set(isSpqrLaunchSplashHost())
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  $introView.set('off')
  $spqrLaunchSplashOpen.set(false)
})

describe('SPQR launch splash', () => {
  it('initializes pane suppression before React renders', async () => {
    vi.resetModules()
    const { $spqrLaunchSplashOpen: freshSplash } = await import('@/store/spqr-launch-splash')

    expect(freshSplash.get()).toBe(true)
  })

  it('holds the mark for its minimum beat, then hands the screen to the windows', async () => {
    await act(async () => {
      render(<SpqrLaunchSplash />)
    })

    expect(splash()?.querySelector('[data-spqr-launch-wordmark]')?.textContent).toBe('SPQR')
    expect(splash()?.getAttribute('aria-hidden')).toBe('true')
    expect(splashPhase()).toBe('in')
    expect(splash()?.querySelector('video')).toHaveProperty('autoplay', false)
    expect(splash()?.querySelector('video')).toHaveProperty('muted', true)
    expect(playVideo).toHaveBeenCalledTimes(1)
    // The layout tree reads this to keep the floating windows out of the DOM.
    expect($spqrLaunchSplashOpen.get()).toBe(true)

    step(MINIMUM_HOLD - 1)
    expect(splashPhase()).toBe('in')

    // Minimum hold reached with a ready app: the mark fades before the field.
    step(1)
    expect(splashPhase()).toBe('word-out')
    expect($spqrLaunchSplashOpen.get()).toBe(true)

    // The field fades with every pane still out of the DOM.
    step(SPQR_SPLASH_WORD_OUT_MS)
    expect(splashPhase()).toBe('field-out')
    expect($spqrLaunchSplashOpen.get()).toBe(true)

    step(SPQR_SPLASH_FIELD_OUT_MS)
    expect(splash()).toBeNull()
    expect($spqrLaunchSplashOpen.get()).toBe(false)
  })

  it('starts its clock only after the native window is revealed', async () => {
    let reveal: (() => void) | undefined
    window.hermesDesktop = {
      deepLinkSchemes: ['spqr'],
      isWindowVisible: () => false,
      onWindowStateChanged: callback => {
        reveal = () => callback({
          isFullscreen: false,
          isVisible: true,
          nativeOverlayWidth: 0,
          windowButtonPosition: null
        })

        return () => undefined
      }
    } as Window['hermesDesktop']

    await act(async () => {
      render(<SpqrLaunchSplash />)
    })

    step(MINIMUM_HOLD + SPQR_SPLASH_WORD_OUT_MS + SPQR_SPLASH_FIELD_OUT_MS)
    expect(splashPhase()).toBe('in')
    expect($spqrLaunchSplashOpen.get()).toBe(true)
    expect(playVideo).not.toHaveBeenCalled()

    act(() => reveal?.())
    expect(playVideo).toHaveBeenCalledTimes(1)
    step(MINIMUM_HOLD)
    expect(splashPhase()).toBe('word-out')
  })

  it('starts anyway when the native reveal never arrives', async () => {
    window.hermesDesktop = {
      deepLinkSchemes: ['spqr'],
      isWindowVisible: () => false,
      onWindowStateChanged: () => () => undefined
    } as unknown as Window['hermesDesktop']

    await act(async () => {
      render(<SpqrLaunchSplash />)
    })

    step(SPQR_SPLASH_REVEAL_FALLBACK_MS - 1)
    expect(splashPhase()).toBe('in')
    expect(playVideo).not.toHaveBeenCalled()

    // A dropped reveal degrades to a late splash, never to a screen the windows
    // can never enter.
    step(1)
    expect(playVideo).toHaveBeenCalledTimes(1)
    step(MINIMUM_HOLD)
    expect(splashPhase()).toBe('word-out')
  })

  it('keeps the poster when video playback is unavailable', async () => {
    playVideo.mockRejectedValueOnce(new Error('codec unavailable'))

    await act(async () => {
      render(<SpqrLaunchSplash />)
    })

    expect(splash()?.querySelector('video')?.getAttribute('poster')).toBeTruthy()
    expect(splashPhase()).toBe('in')
  })

  it('runs on fixed SPQR timing without waiting for Hermes startup or onboarding', async () => {
    setGatewayState('connecting')
    $onboardingDecided.set(false)
    $introView.set('starting')
    $desktopBoot.set(bootState('Hermes is unavailable'))

    await act(async () => {
      render(<SpqrLaunchSplash />)
    })

    step(MINIMUM_HOLD)
    expect(splashPhase()).toBe('word-out')
    expect($spqrLaunchSplashOpen.get()).toBe(true)
  })

  it('gives reduced motion one short static beat and no fades', async () => {
    window.matchMedia = vi.fn().mockReturnValue({
      addEventListener: vi.fn(),
      matches: true,
      removeEventListener: vi.fn()
    }) as unknown as typeof window.matchMedia

    await act(async () => {
      render(<SpqrLaunchSplash />)
    })

    expect(splash()?.querySelector('[data-spqr-launch-wordmark]')).toBeTruthy()
    expect($spqrLaunchSplashOpen.get()).toBe(true)
    expect(playVideo).not.toHaveBeenCalled()

    step(SPQR_SPLASH_REDUCED_HOLD_MS)
    expect(splashPhase()).toBe('word-out')

    step(1)
    step(1)
    expect(splash()).toBeNull()
    expect($spqrLaunchSplashOpen.get()).toBe(false)
  })

  it('never runs outside an SPQR main window', async () => {
    window.spqrDesktop = undefined
    window.hermesDesktop = {} as Window['hermesDesktop']
    $spqrLaunchSplashOpen.set(isSpqrLaunchSplashHost())

    await act(async () => {
      render(<SpqrLaunchSplash />)
    })

    expect(splash()).toBeNull()
    expect($spqrLaunchSplashOpen.get()).toBe(false)
  })
})
