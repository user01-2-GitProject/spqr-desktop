// @vitest-environment jsdom

import type * as PluginSdk from '@hermes/plugin-sdk'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { atom } from 'nanostores'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ForumBoard } from './chat/board'
import { registerPreviewLocales } from './preview/i18n'
import type { ShownEvent } from './preview/shown-api'
import { $unseenResults, followOpenChat, type PreviewState, type RunState } from './preview/state'
import { PreviewPane, previewPosts } from './PreviewPane'

const sdk = vi.hoisted(() => ({ host: {} as Record<string, unknown> }))

vi.mock('@hermes/plugin-sdk', async importOriginal => ({
  ...(await importOriginal<typeof PluginSdk>()),
  host: sdk.host
}))

const board: ForumBoard = {
  readBy: {},
  topics: [
    {
      id: 't1',
      slug: 'orders',
      title: 'Orders',
      updatedAt: 3,
      posts: [
        { id: 'p1', author: 'iggy', kind: 'agent', text: 'old iggy', state: 'done', at: 1, slot: 'claude' },
        { id: 'p2', author: 'codex', kind: 'agent', text: 'codex note', state: 'done', at: 3, slot: 'codex' },
        { id: 'p3', author: 'someone', kind: 'agent', text: 'via slot', state: 'pending', at: 2, slot: 'claude' }
      ]
    }
  ]
}

describe('previewPosts', () => {
  it('shows the selected agent newest first, matching by author or slot', () => {
    expect(previewPosts(board, 'iggy', 'claude').map(post => post.id)).toEqual(['p3', 'p1'])
  })

  it('falls back to the latest Forum output when the agent has none', () => {
    expect(previewPosts(board, 'nobody', 'none').map(post => post.id)).toEqual(['p2', 'p3', 'p1'])
    expect(previewPosts(board, null, null, 1)[0]?.topic).toBe('Orders')
  })
})

describe('the Preview window', () => {
  const $chat = atom<null | string>('one')
  const $visible = atom(true)
  const engine: Record<string, PreviewState> = {}
  const revealPane = vi.fn()

  let sendEngine: (state: PreviewState) => void = () => {}

  let sendRun: (run: null | RunState) => void = () => {}

  let sendPage: (event: ShownEvent) => void = () => {}
  const open = vi.fn(async (_project: string, file: string) => ({ id: file, kind: 'html', src: `about:blank#${file}` }))
  const openRunning = vi.fn(async (run: string) => ({ id: run, src: `about:blank#${run}` }))
  const close = vi.fn(async () => {})

  let stop = () => {}

  const chat = (id: string, files: string[], over: Partial<PreviewState> = {}): PreviewState => ({
    needs_build: false,
    project: `/projects/${id}`,
    results: files.map((path, i) => ({ agent: 'claude', at: 100 * (files.length - i), kind: 'html', path })),
    session_id: id,
    turn: {
      agent: 'claude',
      changed: { complete: true, files: [{ change: 'new', path: 'index.html' }], total: 1 },
      ended: null,
      state: 'working',
      task: 'Make <b>a page</b>'
    },
    ...over
  })

  const shownFile = () => document.querySelector('webview')?.getAttribute('src')?.split('#')[1]

  beforeEach(async () => {
    $chat.set('one')
    $visible.set(true)
    Object.assign(sdk.host, {
      onEvent: (type: string, listener: (event: { payload: unknown }) => void) => {
        if (type === 'spqr.run') {
          sendRun = run => act(() => listener({ payload: { run } }))
        } else {
          sendEngine = payload => act(() => listener({ payload }))
        }

        return () => {}
      },
      paneVisibility: () => $visible,
      request: vi.fn(async (method: string, { session_id }: { session_id: string }) =>
        method === 'spqr.preview' ? engine[session_id] : { run: null }
      ),
      revealPane,
      state: { focusedSessionId: $chat, gateway: atom('open') }
    })
    Object.assign(window, {
      spqrDesktop: {
        shown: {
          close,
          onEvent: (callback: typeof sendPage) => {
            sendPage = event => act(() => callback(event))

            return () => {}
          },
          open,
          openRunning
        }
      }
    })

    const { registerPluginLocales } = await vi.importActual<{
      registerPluginLocales: (id: string, bundles: unknown) => () => void
    }>('@/i18n/plugin-i18n')

    registerPreviewLocales({ register: bundles => registerPluginLocales('spqr', bundles) })
    engine.one = chat('one', ['new.html', 'old.html'])
    engine.two = chat('two', [])
    stop = followOpenChat()
  })

  afterEach(() => {
    cleanup()
    stop()
    vi.clearAllMocks()
    delete (window as { spqrDesktop?: unknown }).spqrDesktop
  })

  it('shows the newest result and what the agent is doing, with agent text as plain text', async () => {
    render(<PreviewPane />)
    await waitFor(() => expect(shownFile()).toBe('new.html'))
    expect(open).toHaveBeenCalledWith('/projects/one', 'new.html')
    expect(screen.getByText('working')).toBeTruthy()
    expect(screen.getByText('Make <b>a page</b>')).toBeTruthy()
    fireEvent.click(screen.getByText('One file changed'))
    expect(screen.getByText('index.html')).toBeTruthy()
  })

  it('stays on the result the user picked and only marks a newer one', async () => {
    render(<PreviewPane />)
    await waitFor(() => expect(shownFile()).toBe('new.html'))
    fireEvent.click(screen.getByText('old.html'))
    await waitFor(() => expect(shownFile()).toBe('old.html'))
    expect(close).toHaveBeenCalledWith('new.html')
    expect(screen.getByText('Show the newest').dataset.news).toBe('false')

    sendEngine(chat('one', ['newer.html', 'new.html', 'old.html']))
    expect(shownFile()).toBe('old.html')
    expect(screen.getByText('Show the newest').dataset.news).toBe('true')
    fireEvent.click(screen.getByText('Show the newest'))
    await waitFor(() => expect(shownFile()).toBe('newer.html'))
  })

  it('follows the open chat and ignores the others', async () => {
    render(<PreviewPane />)
    await waitFor(() => expect(shownFile()).toBe('new.html'))
    act(() => $chat.set('two'))
    await screen.findByText('Results appear here')
    sendEngine(chat('one', ['later.html']))
    expect(shownFile()).toBeUndefined()
    act(() => $chat.set(null))
    await screen.findByText('No chat is open')
  })

  it('counts results that come while the window is hidden, and never opens it', async () => {
    render(<PreviewPane />)
    await waitFor(() => expect(shownFile()).toBe('new.html'))
    fireEvent.click(screen.getByText('old.html'))
    await waitFor(() => expect(shownFile()).toBe('old.html'))
    act(() => $visible.set(false))
    open.mockClear()
    expect($unseenResults.get()).toBe(0)
    sendEngine(chat('one', ['newer.html', 'new.html', 'old.html']))
    expect($unseenResults.get()).toBe(1)
    expect(open).not.toHaveBeenCalled()
    expect(revealPane).not.toHaveBeenCalled()
    act(() => $visible.set(true))
    expect($unseenResults.get()).toBe(0)
    await waitFor(() => expect(shownFile()).toBe('newer.html'))
  })

  it('says in words why a page looks incomplete or can not be shown', async () => {
    render(<PreviewPane />)
    await waitFor(() => expect(shownFile()).toBe('new.html'))
    sendPage({ host: 'cdn.example', id: 'new.html', type: 'blocked' })
    expect(screen.getByText('cdn.example')).toBeTruthy()
    sendPage({ id: 'new.html', type: 'updated' })
    expect(screen.queryByText('cdn.example')).toBeNull()
    sendPage({ id: 'new.html', type: 'gone' })
    expect(screen.getByText('This file is no longer there')).toBeTruthy()
    sendEngine(chat('one', [], { needs_build: true }))
    expect(screen.getByText('There is no page that opens on its own')).toBeTruthy()
  })

  it('starts the project, shows it while it runs, says why it failed, and stops it', async () => {
    const run: RunState = { id: 'run', log: '', project: '/projects/one', status: 'starting' }

    render(<PreviewPane />)
    await waitFor(() => expect(shownFile()).toBe('new.html'))
    sendEngine(chat('one', ['new.html'], { starts: true }))
    fireEvent.click(await screen.findByText('Start'))
    expect(sdk.host.request).toHaveBeenCalledWith('spqr.run.start', { session_id: 'one' })

    sendRun({ ...run, log: 'npm install' })
    expect(screen.getByText('Starting')).toBeTruthy()
    expect(screen.getByText('npm install')).toBeTruthy()
    expect(shownFile()).toBeUndefined()

    sendRun({ ...run, status: 'running' })
    await waitFor(() => expect(shownFile()).toBe('run'))
    expect(document.querySelector('webview')?.getAttribute('partition')).toBe('spqr-run')
    fireEvent.click(screen.getByText('Stop'))
    expect(sdk.host.request).toHaveBeenCalledWith('spqr.run.stop', { session_id: 'one' })

    sendRun({ ...run, log: 'no such thing', status: 'failed' })
    expect(screen.getByText('no such thing')).toBeTruthy()

    sendRun({ ...run, project: '/projects/other', status: 'running' })
    await waitFor(() => expect(shownFile()).toBe('new.html'))
  })
})
