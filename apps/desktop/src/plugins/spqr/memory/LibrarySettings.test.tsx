import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { backupBeforeBurn } from './burn'
import { LibrarySettings } from './LibrarySettings'

vi.mock('@hermes/plugin-sdk', () => ({
  ToggleRow: ({ checked, description, label, onChange }: { checked: boolean; description: string; label: string; onChange: (on: boolean) => void }) => (
    <label>
      <input checked={checked} onChange={e => onChange(e.target.checked)} type="checkbox" />
      {label}
      <span>{description}</span>
    </label>
  )
}))

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('LibrarySettings', () => {
  it('backs up before burning by default', () => {
    render(<LibrarySettings />)

    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true)
    expect(screen.getByText(/writes a backup of every note/)).toBeTruthy()
  })

  it('turning it off is remembered and says the notes go for good', () => {
    render(<LibrarySettings />)
    fireEvent.click(screen.getByRole('checkbox'))

    expect(backupBeforeBurn()).toBe(false)
    expect(screen.getByText(/deletes every note for good/)).toBeTruthy()

    cleanup()
    render(<LibrarySettings />)
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
  })
})
