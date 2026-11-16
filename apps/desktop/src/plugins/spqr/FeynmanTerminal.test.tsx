// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { FeynmanTerminal } from './FeynmanTerminal'

// xterm touches canvas/measurement APIs jsdom doesn't implement, and this suite
// is about OUR wiring (the launch button → PTY), not xterm's rendering. Stub the
// three xterm packages to inert shells so the component's lifecycle runs cleanly.
vi.mock('@xterm/xterm', () => {
  class Terminal {
    cols = 80
    rows = 24
    unicode = { activeVersion: '6' }
    loadAddon() {}
    open() {}
    onData() {
      return { dispose() {} }
    }
    onResize() {
      return { dispose() {} }
    }
    write() {}
    focus() {}
    dispose() {}
  }

  return { Terminal }
})
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }))
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: class {} }))

/**
 * A fake of the `window.hermesDesktop.terminal` PTY bridge that records every
 * write, so a test can assert exactly what the launch button sends into the
 * shell, and can simulate the shell exiting.
 */
function fakeBridge() {
  const writes: Array<{ data: string; id: string }> = []
  let exitCb: (() => void) | undefined
  let started = 0

  const terminal = {
    start: vi.fn(async () => ({ id: `sess-${++started}` })),
    attach: vi.fn(async () => true),
    // The PTY bridge's onData/onExit return a disposer FUNCTION (unlike xterm's
    // IDisposable objects) — the component calls them as `dispose()`.
    onData: vi.fn(() => vi.fn()),
    onExit: vi.fn((_id: string, cb: () => void) => {
      exitCb = cb

      return vi.fn()
    }),
    write: vi.fn((id: string, data: string) => {
      writes.push({ data, id })
    }),
    resize: vi.fn(async () => {}),
    dispose: vi.fn(async () => {})
  }

  return { endShell: () => exitCb?.(), terminal, writes }
}

function installBridge() {
  const bridge = fakeBridge()

  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })

  ;(window as unknown as { hermesDesktop: unknown }).hermesDesktop = {
    terminal: bridge.terminal
  }
  ;(window as unknown as { spqrDesktop: unknown }).spqrDesktop = {
    memory: { list: vi.fn(async () => ({ notes: [] })) }
  }

  return bridge
}

const launchButton = () => screen.getByRole('button', { name: /feynman/i })
const typedFeynman = (writes: Array<{ data: string }>) => writes.filter(w => w.data === 'feynman\r')

afterEach(() => {
  cleanup()
  delete (window as unknown as { hermesDesktop?: unknown }).hermesDesktop
  delete (window as unknown as { spqrDesktop?: unknown }).spqrDesktop
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('FeynmanTerminal — the dedicated terminal that runs feynman', () => {
  it('renders the ▶ feynman launch button', () => {
    installBridge()
    render(<FeynmanTerminal />)

    expect(launchButton()).toBeTruthy()
  })

  it('does not create a shell until the user launches feynman', () => {
    const bridge = installBridge()
    render(<FeynmanTerminal />)

    expect(bridge.terminal.start).not.toHaveBeenCalled()
    expect(typedFeynman(bridge.writes)).toHaveLength(0)
  })

  it('types `feynman` + Enter into the live shell when the button is pressed', async () => {
    const bridge = installBridge()
    render(<FeynmanTerminal />)

    fireEvent.click(launchButton())

    await waitFor(() => expect(bridge.terminal.attach).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(typedFeynman(bridge.writes)).toHaveLength(1))
  })

  it('disposes an unattached shell and lets the user retry', async () => {
    const bridge = installBridge()
    bridge.terminal.attach.mockResolvedValueOnce(false)
    render(<FeynmanTerminal />)

    fireEvent.click(launchButton())

    await waitFor(() => expect(bridge.terminal.dispose).toHaveBeenCalledWith('sess-1'))
    expect(typedFeynman(bridge.writes)).toHaveLength(0)

    fireEvent.click(launchButton())

    await waitFor(() => expect(bridge.terminal.attach).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(typedFeynman(bridge.writes)).toHaveLength(1))
  })

  it('after the shell exits, the button starts a fresh shell that boots straight into feynman', async () => {
    const bridge = installBridge()
    render(<FeynmanTerminal />)
    fireEvent.click(launchButton())
    await waitFor(() => expect(bridge.terminal.attach).toHaveBeenCalledTimes(1))

    bridge.endShell() // the session ends (user ran `exit`, or feynman quit)
    fireEvent.click(launchButton())

    await waitFor(() => expect(bridge.terminal.start).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(typedFeynman(bridge.writes).length).toBeGreaterThan(0))
  })
})
