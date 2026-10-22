/**
 * SPQR — home for everything SPQR Desktop adds on top of Hermes Desktop
 * (bridge jobs, all-agent rooms, shared memory). Keep SPQR changes inside
 * this folder so upstream Hermes merges stay conflict-free.
 *
 * Pages: Shared memory (/shared-memory) and Bridge (/bridge).
 */

import { type HermesPlugin, ROUTES_AREA, SIDEBAR_NAV_AREA, STATUSBAR_AREAS, Tip } from '@hermes/plugin-sdk'

import { BridgeView } from './bridge/BridgeView'
import { registerBridgeLocales } from './bridge/i18n'
import { registerMemoryLocales } from './memory/i18n'
import { MemoryView } from './memory/MemoryView'

function SpqrMarker() {
  return (
    <Tip label="SPQR Desktop">
      <span className="inline-flex h-full items-center px-1.5 text-[0.6875rem] text-(--ui-text-tertiary)">SPQR</span>
    </Tip>
  )
}

const plugin: HermesPlugin = {
  id: 'spqr',
  name: 'SPQR',
  description: 'SPQR additions: agent bridge, all-agent rooms, shared memory.',
  defaultEnabled: true,
  register(ctx) {
    registerMemoryLocales(ctx.i18n)
    ctx.register({
      id: 'shared-memory-page',
      area: ROUTES_AREA,
      data: { path: '/shared-memory' },
      render: () => <MemoryView />
    })

    registerBridgeLocales(ctx.i18n)
    ctx.register({
      id: 'bridge-page',
      area: ROUTES_AREA,
      data: { path: '/bridge' },
      render: () => <BridgeView />
    })

    const nav = () => {
      ctx.register({
        id: 'shared-memory-nav',
        area: SIDEBAR_NAV_AREA,
        order: 25,
        data: { codicon: 'references', label: ctx.i18n.t('title'), path: '/shared-memory' }
      })
      ctx.register({
        id: 'bridge-nav',
        area: SIDEBAR_NAV_AREA,
        order: 26,
        data: { codicon: 'broadcast', label: ctx.i18n.t('bridge.title'), path: '/bridge' }
      })
    }

    nav()
    ctx.i18n.onLocaleChange(nav)
    ctx.register({
      id: 'marker',
      area: STATUSBAR_AREAS.right,
      order: 120,
      render: () => <SpqrMarker />
    })
  }
}

export default plugin
