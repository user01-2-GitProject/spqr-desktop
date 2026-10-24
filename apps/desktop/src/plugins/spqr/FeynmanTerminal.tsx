import '@xterm/xterm/css/xterm.css'

import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { type ITheme, Terminal } from '@xterm/xterm'
import { useEffect, useRef } from 'react'

// The program the lower half of the far-right column exists to run: the launcher
// that "holds the bots" (~/.local/bin/feynman — "Research-first agent shell built
// on Pi"). Booted inside a real shell so a missing/failed launch still leaves a
// usable prompt rather than a dead pane.
const FEYNMAN_COMMAND = 'feynman'

// System monospace stack — no webfont to wait on, so the terminal can open
// immediately (no font-load → refit → reflow race).
const MONO_STACK =
  "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Monaco, 'Cascadia Code', 'Roboto Mono', Consolas, 'Liberation Mono', monospace"

// feynman is a COMPLETE, self-painting agent TUI: it drives the alternate screen
// and sets its own 24-bit SGR colors for everything it draws. Like most agent
// shells it assumes a DARK terminal — so we deliberately do NOT follow the skin.
// SPQR's light mode paints chrome in parchment (#fbf8f1); feynman's palette would
// wash out to near-nothing on it. Instead we give feynman a fixed dark home —
// SPQR oxblood under warm parchment ink — and let the program paint itself on top.
//
// The 16 ANSI slots carry a Roman palette (terracotta, gold, Tyrian purple,
// verdigris bronze, parchment, marble) purely as accent, and only ever surface
// where a program falls back to the standard colors. minimumContrastRatio is left
// OFF (1) so feynman's own deliberate colors render exactly as designed — never
// clamped or "corrected" by the host.
const ROMAN_TERMINAL_THEME: ITheme = {
  background: '#1a0709',
  black: '#2a1416',
  blue: '#5a7fa3',
  brightBlack: '#5c4a44',
  brightBlue: '#7fa3c9',
  brightCyan: '#6fc0b3',
  brightGreen: '#7fd16a',
  brightMagenta: '#b57fa3',
  brightRed: '#e0613f',
  brightWhite: '#fbf8f1',
  brightYellow: '#e8c45a',
  cursor: '#c9a23a',
  cursorAccent: '#1a0709',
  cyan: '#4a9a8f',
  foreground: '#e9e2d4',
  green: '#5db84a',
  magenta: '#8a5a7a',
  red: '#b5452f',
  selectionBackground: 'rgba(201, 162, 58, 0.28)',
  white: '#e9e2d4',
  yellow: '#c9a23a'
}

/**
 * The furthest-right column's lower half (per the SPQR home sketch): a live,
 * space-filling terminal dedicated to the `feynman` agent shell.
 *
 * It does not create a shell or run a command until the user presses the button.
 * The launch action starts a fresh shell and runs `feynman`; after a session exits,
 * the same button starts it again.
 *
 * Self-contained by design — it depends only on the public xterm packages and
 * the `window.hermesDesktop.terminal` PTY bridge, never on app internals, so it
 * honours the plugin import boundary. It owns its OWN PTY + xterm instance, so
 * it never contends with the app's single persistent-terminal takeover overlay.
 */
export function FeynmanTerminal() {
  const hostRef = useRef<HTMLDivElement | null>(null)
  // The launch button lives in render; its action lives inside the effect (where
  // the session + PTY bridge do). This ref is the seam between them — the effect
  // installs the real launcher, and the button calls through it.
  const launchRef = useRef<() => void>(() => {})

  // The effect below assigns launchRef.current (the button's launch action). That
  // is an imperative handle installed once from the effect's own closure — NOT a
  // reactive/atom value mirrored into a ref — so the stale-read hazard the rule
  // guards against (see eslint.config.mjs) does not apply here.
  // eslint-disable-next-line no-restricted-syntax -- imperative handle install, not an atom/reactive mirror
  useEffect(() => {
    const host = hostRef.current
    const terminalApi = window.hermesDesktop?.terminal

    if (!host) {
      return
    }

    let disposed = false
    let sessionId: null | string = null
    let sessionAlive = false
    let starting = false
    // A click that lands before the first shell is ready: remembered so feynman
    // launches the instant the session attaches, instead of being dropped.
    let pendingLaunch = false
    let lastSentSize: { cols: number; rows: number } | null = null
    const ptyDisposers: Array<() => void> = []

    const term = new Terminal({
      allowProposedApi: true,
      allowTransparency: false,
      convertEol: true,
      cursorBlink: true,
      fontFamily: MONO_STACK,
      fontSize: 11,
      fontWeight: 'normal',
      fontWeightBold: 'bold',
      letterSpacing: 0,
      lineHeight: 1.12,
      // Off (1): never clamp — feynman paints its own deliberate colors and the
      // dark ROMAN_TERMINAL_THEME background already guarantees legibility.
      minimumContrastRatio: 1,
      scrollback: 1000,
      theme: ROMAN_TERMINAL_THEME
    })

    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new Unicode11Addon())
    term.unicode.activeVersion = '11'
    term.open(host)

    const doFit = () => {
      if (host.clientWidth > 0 && host.clientHeight > 0) {
        try {
          fit.fit()
        } catch {
          // Mid-transition layout — the observer refits on the next tick.
        }
      }
    }

    // Keystrokes → PTY. Guarded until the session exists (xterm grabs focus on
    // open, before start() resolves); those pre-boot keys are harmlessly dropped.
    const inputDisposable = term.onData(data => {
      if (sessionId) {
        void terminalApi?.write(sessionId, data)
      }
    })

    // FitAddon changed the grid → resize the PTY, deduped so an unchanged fit
    // doesn't spam SIGWINCH into the child.
    const resizeDisposable = term.onResize(({ cols, rows }) => {
      if (sessionId && (lastSentSize?.cols !== cols || lastSentSize?.rows !== rows)) {
        lastSentSize = { cols, rows }
        void terminalApi?.resize(sessionId, { cols, rows })
      }
    })

    doFit()
    const observer = new ResizeObserver(() => doFit())
    observer.observe(host)

    // Start a shell and run Feynman only after the user asks.
    const startSession = (autoLaunchFeynman: boolean) => {
      if (!terminalApi) {
        term.write('\r\n\x1b[2mThe Feynman terminal requires the desktop app.\x1b[0m\r\n')

        return
      }

      if (starting) {
        return
      }

      starting = true

      // Relaunch after an earlier session exited: drop the dead session's
      // listeners (and the session itself) so output isn't double-written.
      ptyDisposers.splice(0).forEach(dispose => dispose())

      if (sessionId) {
        void terminalApi.dispose(sessionId)
        sessionId = null
      }

      void terminalApi
        .start({ cols: term.cols, rows: term.rows })
        .then(async session => {
          if (disposed) {
            void terminalApi.dispose(session.id)

            return
          }

          sessionId = session.id
          lastSentSize = { cols: term.cols, rows: term.rows }

          // Register output/exit BEFORE attach so the shell's boot output (which
          // attach replays) lands in the viewport.
          ptyDisposers.push(
            terminalApi.onData(session.id, chunk => term.write(chunk)),
            terminalApi.onExit(session.id, () => {
              sessionAlive = false

              if (!disposed) {
                term.write('\r\n\x1b[2m[session ended — press ▶ feynman to start it again]\x1b[0m\r\n')
              }
            })
          )

          const attached = await terminalApi.attach(session.id)

          if (disposed) {
            return
          }

          if (!attached) {
            ptyDisposers.splice(0).forEach(dispose => dispose())
            sessionId = null
            starting = false
            pendingLaunch = false
            void terminalApi.dispose(session.id)
            term.write('\r\n\x1b[31mFeynman terminal could not attach to its shell. Press ▶ feynman to retry.\x1b[0m\r\n')

            return
          }

          sessionAlive = true
          starting = false

          doFit()
          void terminalApi.resize(session.id, { cols: term.cols, rows: term.rows })

          // The start action comes from the launch button. Honor a click that
          // arrived while the shell was starting via pendingLaunch.
          if (autoLaunchFeynman || pendingLaunch) {
            pendingLaunch = false
            void terminalApi.write(session.id, `${FEYNMAN_COMMAND}\r`)
          }

          term.focus()
        })
        .catch(error => {
          starting = false
          sessionAlive = false

          if (sessionId) {
            ptyDisposers.splice(0).forEach(dispose => dispose())
            void terminalApi.dispose(sessionId)
            sessionId = null
          }

          pendingLaunch = false

          if (!disposed) {
            const message = error instanceof Error ? error.message : String(error)
            term.write(`\r\n\x1b[31mFeynman terminal failed to start: ${message}\x1b[0m\r\n`)
          }
        })
    }

    // What the ▶ feynman button does: start a shell and launch Feynman, or queue
    // that launch while the shell is starting.
    launchRef.current = () => {
      if (starting) {
        pendingLaunch = true
      } else if (!sessionAlive) {
        startSession(true)
      }
    }

    term.write('Press ▶ feynman to start a session.\r\n')

    return () => {
      disposed = true

      observer.disconnect()
      ptyDisposers.forEach(dispose => dispose())
      inputDisposable.dispose()
      resizeDisposable.dispose()

      if (sessionId) {
        void terminalApi?.dispose(sessionId)
      }

      term.dispose()
    }
  }, [])

  return (
    <div className="spqr-feynman-term" data-slot="spqr_feynman_terminal">
      <div className="spqr-feynman-bar">
        <button
          aria-label="Launch feynman"
          className="spqr-feynman-launch"
          onClick={() => launchRef.current()}
          type="button"
        >
          <span aria-hidden="true" className="spqr-feynman-launch-glyph">
            ▶
          </span>
          feynman
        </button>
      </div>
      <div className="spqr-feynman-term-host" ref={hostRef} />
    </div>
  )
}
