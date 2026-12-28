import { afterEach, describe, expect, it, vi } from 'vitest'

import { $notifications, clearNotifications } from '@/store/notifications'

import { exportSession } from './session-export'

vi.mock('@/hermes', async importOriginal => ({
  ...(await importOriginal<object>()),
  getAllSessionMessages: vi.fn(async () => ({ messages: [{ content: 'Hello', role: 'user' }] }))
}))

describe('exportSession in SPQR', () => {
  const desktop = window.hermesDesktop

  afterEach(() => {
    window.hermesDesktop = desktop
    clearNotifications()
  })

  const saveAs = (result: { canceled?: boolean; path?: string; saved: boolean }) => {
    const saveTextFileAs = vi.fn(async (_request: { content: string; defaultPath?: string }) => result)
    window.hermesDesktop = { ...desktop, deepLinkSchemes: ['spqr'], saveTextFileAs } as unknown as Window['hermesDesktop']

    return saveTextFileAs
  }

  it('says the chat is exported once the file is written', async () => {
    const saveTextFileAs = saveAs({ path: '/home/u/hello.json', saved: true })
    await exportSession('s1', { title: 'Hello' })

    expect(saveTextFileAs.mock.calls[0]?.[0].defaultPath).toBe('hello-s1.json')
    expect(JSON.parse(saveTextFileAs.mock.calls[0]![0].content).messages).toHaveLength(1)
    expect($notifications.get().map(item => item.message)).toEqual(['Session exported'])
  })

  it('says nothing when the user cancels the save dialog', async () => {
    saveAs({ canceled: true, saved: false })
    await exportSession('s1', { title: 'Hello' })

    expect($notifications.get()).toEqual([])
  })
})
