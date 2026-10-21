/**
 * SPQR — home for everything SPQR Desktop adds on top of Hermes Desktop
 * (bridge jobs, all-agent rooms, shared memory). Keep SPQR changes inside
 * this folder so upstream Hermes merges stay conflict-free.
 *
 * For now it only shows a status-bar marker so you can see the fork is live.
 */

import { type HermesPlugin, STATUSBAR_AREAS, Tip } from '@hermes/plugin-sdk'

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
    ctx.register({
      id: 'marker',
      area: STATUSBAR_AREAS.right,
      order: 120,
      render: () => <SpqrMarker />
    })
  }
}

export default plugin
