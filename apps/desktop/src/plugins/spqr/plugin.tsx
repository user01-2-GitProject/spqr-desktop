/**
 * SPQR owns the app experience for agent tasks, Forum rooms, and shared memory.
 * Keep these features inside this plugin so source adapted from upstream projects
 * stays isolated and easier to update.
 *
 * Pages: Home (/bridge), Bridge console (/bridge-console), and Library of Alexandria.
 */

import './command.css'

import { type HermesPlugin, host, ROUTES_AREA, SIDEBAR_NAV_AREA, STATUSBAR_AREAS, Tip, TITLEBAR_AREAS } from '@hermes/plugin-sdk'

import { BridgeView } from './bridge/BridgeView'
import { registerBridgeLocales } from './bridge/i18n'
import { ChatsColumn, Reserved } from './Columns'
import { CommandPane } from './CommandPane'
import { HomeView } from './HomeView'
import { registerMemoryLocales } from './memory/i18n'
import { LibrarySettings } from './memory/LibrarySettings'
import { MemoryView } from './memory/MemoryView'
import { startRomanNumerals } from './numerals'
import { applySpqrWording } from './wording'

// Before the first render, so every screen reads SPQR from the start.
applySpqrWording()

function SpqrMarker() {
  return (
    <Tip label="SPQR">
      <span className="inline-flex h-full items-center px-1.5 text-[0.6875rem] text-(--ui-text-tertiary)">SPQR</span>
    </Tip>
  )
}

/** Always-visible SPQR doors in the titlebar, whichever sidebar tab or page is showing. */
/** Every SPQR pane, so one click can bring any closed one back. */
const SPQR_PANES = ['spqr:command', 'spqr:chats', 'spqr:upper', 'spqr:lower']

function openSpqrHome() {
  host.navigate('/bridge')
  host.revealPane('spqr:command')
}

function SpqrTitlebar({ bridge, memory }: { bridge: string; memory: string }) {
  const link = 'rounded px-2 py-0.5 text-[0.75rem] text-(--ui-text-secondary) hover:bg-(--ui-bg-tertiary) hover:text-(--ui-text-primary)'

  return (
    <div className="flex h-full items-center gap-1 px-2 [-webkit-app-region:no-drag]">
      <Tip label="Home">
        <button
          className="rounded px-1 text-[0.8125rem] font-bold tracking-[0.2em] text-(--ui-text-primary) hover:bg-(--ui-bg-tertiary)"
          data-slot="spqr_titlebar_mark"
          onClick={openSpqrHome}
          type="button"
        >
          SPQR
        </button>
      </Tip>
      <button className={link} onClick={openSpqrHome} type="button">
        Home
      </button>
      <button className={link} onClick={() => host.navigate('/bridge-console')} type="button">
        {bridge}
      </button>
      <button className={link} onClick={() => host.navigate('/shared-memory')} type="button">
        {memory}
      </button>
      <Tip label="Bring back any closed SPQR panel">
        <button className={link} onClick={() => SPQR_PANES.forEach(id => host.revealPane(id))} type="button">
          Panels
        </button>
      </Tip>
    </div>
  )
}

const plugin: HermesPlugin = {
  id: 'spqr',
  name: 'SPQR',
  description: 'SPQR: agent tasks, Forum rooms, and shared memory.',
  defaultEnabled: true,
  register(ctx) {
    registerMemoryLocales(ctx.i18n)
    ctx.registerSettingsPage({ id: 'library', title: 'Library of Alexandria', icon: 'library', render: () => <LibrarySettings /> })
    // Every number in the interface is a Roman numeral while the SPQR skin is on.
    startRomanNumerals(() => document.documentElement.dataset.hermesTheme === 'spqr')
    // SPQR's game menu, beside the standard sessions and bots tabs.
    ctx.register({
      id: 'command',
      area: 'panes',
      title: 'SPQR',
      data: {
        placement: 'left',
        width: '300px',
        collapsible: true,
        hideOnly: true,
        dock: { pane: 'sessions', pos: 'center', enforce: true }
      },
      render: () => <CommandPane />
    })

    // Furthest-right column (per the home sketch): the Library of Alexandria on
    // top, the Feynman terminal (running `feynman`) filling the space below.
    // Anchor it beyond the core files sidebar (the pane headed by the current
    // project name), rather than merely beyond the workspace, so it occupies
    // the true outside edge even when the files sidebar is open.
    ctx.register({
      id: 'chats',
      area: 'panes',
      title: 'Library',
      data: {
        placement: 'main',
        width: '300px',
        lifecycleKeepAlive: true,
        dock: { pane: 'files', pos: 'right', enforce: true }
      },
      render: () => <ChatsColumn />
    })

    // Reserved strips above and below the main view; designs still to come.
    ctx.register({
      id: 'upper',
      area: 'panes',
      title: 'Menu',
      data: { placement: 'main', height: '64px', dock: { pane: 'workspace', pos: 'top' } },
      render: () => (
        <div className="spqr-pane-fill">
          <Reserved label="Future menu" slot="spqr_upper" />
        </div>
      )
    })
    ctx.register({
      id: 'lower',
      area: 'panes',
      title: 'Lower',
      data: { placement: 'main', height: '140px', dock: { pane: 'workspace', pos: 'bottom' } },
      render: () => (
        <div className="spqr-pane-fill">
          <Reserved label="To be decided" slot="spqr_lower" />
        </div>
      )
    })
    ctx.register({
      id: 'shared-memory-page',
      area: ROUTES_AREA,
      data: { path: '/shared-memory' },
      render: () => <MemoryView />
    })

    registerBridgeLocales(ctx.i18n)
    ctx.register({
      id: 'home-page',
      area: ROUTES_AREA,
      data: { path: '/bridge' },
      render: () => <HomeView />
    })
    ctx.register({
      id: 'bridge-page',
      area: ROUTES_AREA,
      data: { path: '/bridge-console' },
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
        id: 'home-nav',
        area: SIDEBAR_NAV_AREA,
        order: 24,
        data: { codicon: 'home', label: 'Home', path: '/bridge' }
      })
      ctx.register({
        id: 'bridge-nav',
        area: SIDEBAR_NAV_AREA,
        order: 27,
        data: { codicon: 'broadcast', label: ctx.i18n.t('bridge.title'), path: '/bridge-console' }
      })
    }

    nav()
    ctx.i18n.onLocaleChange(nav)
    ctx.register({
      id: 'titlebar',
      area: TITLEBAR_AREAS.left,
      order: 50,
      render: () => <SpqrTitlebar bridge={ctx.i18n.t('bridge.title')} memory={ctx.i18n.t('title')} />
    })
    ctx.register({
      id: 'marker',
      area: STATUSBAR_AREAS.right,
      order: 120,
      render: () => <SpqrMarker />
    })
  }
}

export default plugin
