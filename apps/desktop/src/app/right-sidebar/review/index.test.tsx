import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { HermesReviewFile } from '@/global'
import { I18nProvider } from '@/i18n'
import { $panesFlipped } from '@/store/layout'
import {
  $reviewDiff,
  $reviewDiffLoading,
  $reviewFiles,
  $reviewIsRepo,
  $reviewLoading,
  $reviewPlain,
  $reviewRefused,
  $reviewRevertTarget,
  $reviewScope,
  $reviewSelectedPath
} from '@/store/review'

import { ReviewPane } from './index'

const file = (path: string): HermesReviewFile => ({ added: 1, path, removed: 0, staged: false, status: 'M' })

// Radix menus use pointer capture and scrollIntoView; jsdom has neither.
beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => undefined
  Element.prototype.scrollIntoView ??= () => undefined
})

function renderPane() {
  return render(
    <I18nProvider configClient={null} initialLocale="en">
      <ReviewPane />
    </I18nProvider>
  )
}

describe('ReviewPane header gating', () => {
  beforeEach(() => {
    $panesFlipped.set(false)
    $reviewFiles.set([file('a.ts')])
    $reviewIsRepo.set(true)
    $reviewLoading.set(false)
    $reviewDiff.set(null)
    $reviewDiffLoading.set(false)
    $reviewSelectedPath.set(null)
    $reviewScope.set('uncommitted')
  })

  afterEach(() => {
    cleanup()
    $reviewFiles.set([])
    $reviewScope.set('uncommitted')
  })

  it('enables stage-all / revert-all under the uncommitted scope', () => {
    renderPane()

    expect((screen.getByLabelText('Stage all') as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByLabelText('Revert all') as HTMLButtonElement).disabled).toBe(false)
  })

  it('disables stage-all / revert-all under the branch scope (read-only)', () => {
    $reviewScope.set('branch')

    renderPane()

    expect((screen.getByLabelText('Stage all') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText('Revert all') as HTMLButtonElement).disabled).toBe(true)
  })

  it('renders the three scope tabs and switches scope on selection', () => {
    renderPane()

    expect(screen.getByRole('button', { name: 'Uncommitted', pressed: true })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Last turn', pressed: false })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Branch', pressed: false }))

    expect($reviewScope.get()).toBe('branch')
  })

  it('narrow-pane dropdown names the active scope and switches it', () => {
    $reviewScope.set('lastTurn')
    renderPane()

    const trigger = screen.getByRole('button', { name: 'Last turn', expanded: false })
    fireEvent.keyDown(trigger, { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Uncommitted' }))

    expect($reviewScope.get()).toBe('uncommitted')
  })
})

describe('ReviewPane in a folder without git', () => {
  const plain = { keptAt: Date.UTC(2026, 0, 2, 12), leftOut: [] as string[], more: 0, problem: null, ready: true, seen: 's' }

  beforeEach(() => {
    $reviewFiles.set([file('a.ts')])
    $reviewIsRepo.set(true)
    $reviewLoading.set(false)
    $reviewSelectedPath.set('a.ts')
    $reviewScope.set('branch')
    $reviewPlain.set(plain)
  })

  afterEach(() => {
    cleanup()
    $reviewFiles.set([])
    $reviewSelectedPath.set(null)
    $reviewRevertTarget.set(undefined)
    $reviewScope.set('uncommitted')
    $reviewPlain.set(null)
  })

  it('offers Keep and Undo, and nothing about staging, branches or commits', () => {
    renderPane()

    expect(screen.getByRole('button', { name: 'Keep changes' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Undo all' })).toBeTruthy()
    expect(screen.queryByText(/stage|branch|last turn|commit|push|revert|pull request/i)).toBeNull()
    expect(screen.queryByLabelText(/stage|branch|last turn|commit|push|revert|pull request/i)).toBeNull()
  })

  it('says why Keep or Undo left something, and how many changes are not listed', () => {
    $reviewPlain.set({ ...plain, more: 7 })
    $reviewRefused.set('keepRefusedWorking')

    try {
      const { unmount } = renderPane()

      expect(screen.getByRole('alert').textContent).toMatch(/still working in this folder/)
      expect(screen.getByText(/not listed here.*: 7/)).toBeTruthy()
      unmount()
      $reviewRefused.set('undoRefusedChanged')
      renderPane()
      expect(screen.getByRole('alert').textContent).toMatch(/changed after this list was made.*undo again/)
    } finally {
      $reviewRefused.set(null)
    }
  })

  it('says since when, that own changes go too, and which files are deleted', () => {
    $reviewRevertTarget.set({ deletes: ['new.txt'], more: 0, path: null })
    renderPane()

    expect(screen.getByText(/how it was on Jan 2, 2026.*your own changes too/)).toBeTruthy()
    expect(screen.getByText('new.txt')).toBeTruthy()
  })

  it('names what is not covered, and says why there is nothing to show', () => {
    $reviewPlain.set({ ...plain, leftOut: ['node_modules/'] })

    const { rerender } = renderPane()

    expect(screen.getByText('node_modules')).toBeTruthy()

    const show = (problem: null | string) => {
      $reviewFiles.set([])
      $reviewPlain.set({ keptAt: null, leftOut: [], more: 0, problem, ready: false, seen: null })
      rerender(
        <I18nProvider configClient={null} initialLocale="en">
          <ReviewPane />
        </I18nProvider>
      )
    }

    show('This folder is too big.')
    expect(screen.getByText(/can not be shown or undone\. This folder is too big\./)).toBeTruthy()
    show(null)
    expect(screen.getByText(/no saved copy of this folder yet/)).toBeTruthy()
    expect(screen.queryByText('No diffs')).toBeNull()
  })
})
