import { useEffect, useRef, useState } from 'react'

import { prefersReducedMotion } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import colosseumMotionUrl from '@/plugins/spqr/assets/colosseum-animated.mp4'
import colosseumPosterUrl from '@/plugins/spqr/assets/colosseum.webp'
import { $spqrLaunchSplashOpen, isSpqrLaunchSplashHost } from '@/store/spqr-launch-splash'

/**
 * SPQR's app-launch splash.
 *
 * The primary SPQR window opens as an oxblood field carrying the gold SPQR
 * wordmark. It fades in, holds, then fades out and the windows appear. The
 * layout tree keeps the floating windows out of the DOM while this is on screen,
 * so the launch really has no windows rather than windows hidden behind a picture.
 *
 * The choreography lives here in React state and timers (not CSS keyframes) so
 * a test can drive it with fake timers; CSS only owns the opacity transitions.
 * Under `prefers-reduced-motion` the mark appears and goes without fades.
 */

type Phase = 'in' | 'word-out' | 'field-out' | 'done'

/** Fade-in of the wordmark itself. The field is opaque from the first frame. */
export const SPQR_SPLASH_FADE_IN_MS = 900
/** How long the finished mark is held at minimum, before the app may be ready. */
export const SPQR_SPLASH_MIN_HOLD_MS = 1_500
/** Mark fades first, then the field — so gold never sits over the revealed app. */
export const SPQR_SPLASH_WORD_OUT_MS = 320
export const SPQR_SPLASH_FIELD_OUT_MS = 500
/** Reduced motion: one short, static beat instead of the fade choreography. */
export const SPQR_SPLASH_REDUCED_HOLD_MS = 700
/** Bound on waiting for the native reveal. A reveal signal that never arrives
 * must not hold the screen — and the layout tree, which keeps the windows out
 * of the DOM while the splash is open — forever. The field is opaque from the
 * first frame, so starting late costs nothing visually. */
export const SPQR_SPLASH_REVEAL_FALLBACK_MS = 5_000

const DISPLAY_FONT = "'Cinzel', 'Times New Roman', Times, serif"
const FIELD = '#2A0A0D'
const GOLD = '#E7CB72'

export function SpqrLaunchSplash() {
  const [host] = useState(isSpqrLaunchSplashHost)
  const [reduce] = useState(prefersReducedMotion)
  const [phase, setPhase] = useState<Phase>('in')
  const [revealed, setRevealed] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (!host) {
      return
    }

    let hold: number | undefined
    let fallback: number | undefined
    let started = false
    const start = () => {
      if (started) {
        return
      }

      started = true

      if (fallback !== undefined) {
        window.clearTimeout(fallback)
        fallback = undefined
      }

      setRevealed(true)

      if (!reduce) {
        const playback = videoRef.current?.play()

        playback?.catch(() => undefined)
      }

      hold = window.setTimeout(
        () => setPhase('word-out'),
        reduce ? SPQR_SPLASH_REDUCED_HOLD_MS : SPQR_SPLASH_FADE_IN_MS + SPQR_SPLASH_MIN_HOLD_MS
      )
    }
    // Subscribe before the synchronous read so a reveal between the two cannot
    // be missed; the read covers a renderer that mounted after native show.
    const unsubscribe = window.hermesDesktop?.onWindowStateChanged?.(state => {
      if (state.isVisible) {
        start()
      }
    })

    if (window.hermesDesktop?.isWindowVisible?.() ?? true) {
      start()
    }

    // A dropped reveal event (Electron#51972, or a show that lands before this
    // effect) must degrade to a late splash, never to a screen the windows can
    // never enter.
    if (!started) {
      fallback = window.setTimeout(start, SPQR_SPLASH_REVEAL_FALLBACK_MS)
    }

    return () => {
      unsubscribe?.()

      if (hold !== undefined) {
        window.clearTimeout(hold)
      }

      if (fallback !== undefined) {
        window.clearTimeout(fallback)
      }
    }
  }, [host, reduce])

  useEffect(() => {
    if (!host) {
      return
    }

    if (phase === 'word-out') {
      const id = window.setTimeout(() => setPhase('field-out'), reduce ? 0 : SPQR_SPLASH_WORD_OUT_MS)

      return () => window.clearTimeout(id)
    }

    if (phase === 'field-out') {
      const id = window.setTimeout(() => {
        $spqrLaunchSplashOpen.set(false)
        setPhase('done')
      }, reduce ? 0 : SPQR_SPLASH_FIELD_OUT_MS)

      return () => window.clearTimeout(id)
    }
  }, [host, phase, reduce])

  if (!host || phase === 'done') {
    return null
  }

  const leaving = phase === 'word-out' || phase === 'field-out'
  const fieldOut = phase === 'field-out'
  const markDuration = leaving ? SPQR_SPLASH_WORD_OUT_MS : SPQR_SPLASH_FADE_IN_MS

  return (
    <div
      // Decorative: a launch flourish must not be announced, and must not
      // become a status region a screen reader waits on.
      aria-hidden
      className={cn('fixed inset-0 grid place-items-center overflow-hidden')}
      // Covers the whole app — must stay filled under window glass. Contract:
      // `[data-glass-opaque]` in styles.css.
      data-glass-opaque=""
      data-phase={phase}
      data-spqr-launch-splash=""
      role="presentation"
      style={{
        backgroundColor: FIELD,
        boxShadow: 'inset 0 0 0 1px rgba(201, 162, 58, 0.18)',
        opacity: fieldOut ? 0 : 1,
        transition: reduce ? undefined : `opacity ${SPQR_SPLASH_FIELD_OUT_MS}ms ease-out`,
        zIndex: 'var(--z-splash)'
      }}
    >
      <video
        aria-hidden
        className="pointer-events-none absolute inset-0 size-full object-cover"
        muted
        playsInline
        poster={colosseumPosterUrl}
        ref={videoRef}
        src={colosseumMotionUrl}
      />

      {/* Oxblood light from above, a faint gold bounce from the floor. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(rgba(42, 10, 13, 0.64), rgba(42, 10, 13, 0.76)), radial-gradient(120% 90% at 50% 0%, rgba(90, 18, 24, 0.72), transparent 62%), radial-gradient(90% 70% at 50% 110%, rgba(201, 162, 58, 0.16), transparent 60%)'
        }}
      />

      <div className="relative flex flex-col items-center gap-7 px-10 text-center">
        <div
          className="select-none whitespace-nowrap uppercase"
          data-spqr-launch-wordmark=""
          style={{
            color: GOLD,
            fontFamily: DISPLAY_FONT,
            fontSize: 'clamp(3.5rem, 11vw, 7.5rem)',
            fontWeight: 700,
            letterSpacing: '0.34em',
            lineHeight: 1,
            opacity: revealed && !leaving ? 1 : 0,
            textIndent: '0.34em',
            transition: reduce ? undefined : `opacity ${markDuration}ms ease-out`
          }}
        >
          SPQR
        </div>

        {/* The name behind the letters, in the epigraphic V-for-U spelling. */}
        <div
          aria-hidden
          className="uppercase"
          style={{
            color: GOLD,
            fontFamily: DISPLAY_FONT,
            fontSize: 'clamp(0.55rem, 1.1vw, 0.75rem)',
            fontWeight: 600,
            letterSpacing: '0.48em',
            opacity: revealed && !leaving ? 0.72 : 0,
            textIndent: '0.48em',
            transition: reduce
              ? undefined
              : `opacity ${markDuration}ms ease-out ${leaving ? 0 : SPQR_SPLASH_FADE_IN_MS}ms`
          }}
        >
          Senatvs Popvlvsqve Romanvs
        </div>
      </div>
    </div>
  )
}
