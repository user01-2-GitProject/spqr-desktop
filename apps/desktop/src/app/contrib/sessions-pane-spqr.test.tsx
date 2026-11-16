import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, expect, it, vi } from 'vitest'

vi.mock('@/contrib/plugins', () => ({ discoverBundledPlugins: vi.fn() }))

const desktop = window.hermesDesktop
window.hermesDesktop = { ...desktop, deepLinkSchemes: ['spqr'] } as Window['hermesDesktop']

const { registry } = await import('@/contrib/registry')

await import('./controller')

afterAll(() => {
  window.hermesDesktop = desktop
})

it('uses the Sessions slot for the SPQR Colosseum menu', () => {
  const forum = registry.getArea('panes').find(contribution => contribution.id === 'sessions')!
  const data = forum.data as { tabTitle: () => ReactNode; tabTitleText: () => string }

  expect(forum.title).toBe('COLOSSEUM')
  expect(data.tabTitleText()).toBe('COLOSSEUM')
  expect(renderToStaticMarkup(data.tabTitle())).toContain('COLOSSEUM')
  expect(renderToStaticMarkup(forum.render!())).toContain('spqr_forum_menu')
})
