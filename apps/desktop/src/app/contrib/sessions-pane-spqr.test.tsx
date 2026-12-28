import type { ReactElement, ReactNode } from 'react'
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

it('shows the projects and chats sidebar in SPQR, as Hermes does', () => {
  const pane = registry.getArea('panes').find(contribution => contribution.id === 'sessions')!
  const data = pane.data as { tabTitle: () => ReactNode; tabTitleText: () => string }

  expect(pane.title).toBe('PROJECTS')
  expect(data.tabTitleText()).toBe('PROJECTS')
  expect(renderToStaticMarkup(data.tabTitle())).toContain('PROJECTS')
  expect((pane.render!() as ReactElement<{ part: string }>).props.part).toBe('sidebar')
})
