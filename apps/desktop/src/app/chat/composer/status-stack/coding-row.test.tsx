import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { atom } from 'nanostores'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { $notifications, clearNotifications } from '@/store/notifications'

vi.mock('@/store/coding-status', () => ({
  registerRepoStatusCwd: () => undefined,
  repoStatusForCwd: (cwd: string) =>
    atom(cwd === '/plain' ? { added: 4, changed: 2, plain: true, removed: 1 } : {
      added: 12,
      ahead: 0,
      behind: 0,
      branch: 'bb/hitbox',
      defaultBranch: 'main',
      detached: false,
      removed: 3,
      untracked: 0
    }),
  repoWorktreesForCwd: () => atom([])
}))

const { CodingStatusRow } = await import('./coding-row')

describe('CodingStatusRow', () => {
  afterEach(() => {
    cleanup()
  })

  it('opens the review pane from the branch and the diff counts, never the bar itself', () => {
    const onOpen = vi.fn()

    const { container } = render(<CodingStatusRow onOpen={onOpen} repoPath="/repo" />)

    const bar = container.querySelector<HTMLElement>('.coding-status-bar')

    expect(bar).not.toBeNull()

    fireEvent.click(bar!)
    expect(onOpen).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('bb/hitbox'))
    expect(onOpen).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByText('12'))
    expect(onOpen).toHaveBeenCalledTimes(2)
  })

  it('leads to Review in a folder without git, with nothing about branches', () => {
    const onOpen = vi.fn()

    render(<CodingStatusRow onBranchOff={vi.fn()} onOpen={onOpen} repoPath="/plain" />)
    fireEvent.click(screen.getByRole('button', { name: /Review.*2 changed/ }))

    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('offers no new worktree in SPQR, but still the switch to an existing branch', async () => {
    const desktop = window.hermesDesktop
    window.hermesDesktop = { ...desktop, deepLinkSchemes: ['spqr'] } as Window['hermesDesktop']

    try {
      render(<CodingStatusRow onBranchOff={vi.fn()} onOpen={vi.fn()} onSwitchBranch={vi.fn()} repoPath="/repo" />)
      fireEvent.pointerDown(screen.getByRole('button', { name: 'New branch' }), { button: 0, pointerType: 'mouse' })

      expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual(['Switch to main'])
    } finally {
      window.hermesDesktop = desktop
    }
  })

  it('copies the absolute cwd inline — checkmark feedback, no toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    clearNotifications()

    render(<CodingStatusRow onOpen={() => undefined} repoPath="/Users/someone/www/repo" />)

    // Painted tildified, copied raw.
    expect(screen.getByText('~/www/repo')).toBeTruthy()

    const copy = screen.getByRole('button', { name: 'Copy path' })

    fireEvent.click(copy)

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('/Users/someone/www/repo'))
    // Confirmation is the button turning into a checkmark, not a notification.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy())
    expect($notifications.get()).toHaveLength(0)
  })
})
