import { expect, it, vi } from 'vitest'

vi.mock('@/store/notifications', () => ({ notify: vi.fn() }))

// Own file (fresh module registry): no user input has happened since this
// "launch", so startup reveals must leave a remembered hide alone.
it('a startup reveal before any user input does not undo a saved hide', async () => {
  window.localStorage.setItem('hermes.desktop.hiddenSpqrWindows.v1', JSON.stringify(['workspace', 'spqr:forum']))
  const store = await import('./store')

  expect([...store.$hiddenTreePanes.get()].sort()).toEqual(['spqr:forum', 'workspace'])

  store.revealTreePane('workspace') // what route restore does at boot

  expect(store.$hiddenTreePanes.get().has('workspace')).toBe(true)
  expect([...store.$hiddenSpqrWindows.get()].sort()).toEqual(['spqr:forum', 'workspace'])

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' })) // the user acts
  store.revealTreePane('workspace')

  expect(store.$hiddenTreePanes.get().has('workspace')).toBe(false)
  expect([...store.$hiddenSpqrWindows.get()]).toEqual(['spqr:forum'])
})
