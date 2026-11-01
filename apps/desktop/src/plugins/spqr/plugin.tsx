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
import { ChatDock } from './chats/ChatDock'
import { ChatsColumn } from './Columns'
import { CommandPane } from './CommandPane'
import { HomeView } from './HomeView'
import { registerMemoryLocales } from './memory/i18n'
import { LibrarySettings } from './memory/LibrarySettings'
import { MemoryView } from './memory/MemoryView'
import { startRomanNumerals } from './numerals'
import { applySpqrWording } from './wording'
import { WorkflowPane } from './workflow/WorkflowPane'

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
/** Every functional SPQR pane, so one click can bring any closed one back. */
const SPQR_PANES = ['spqr:command', 'spqr:commons', 'spqr:workflow', 'spqr:chats']

function openSpqrHome() {
  host.navigate('/bridge')
  host.revealPane('spqr:command')
}

function SpqrTitlebar({ memory }: { memory: string }) {
  const link = 'rounded px-2 py-0.5 text-[0.75rem] text-(--ui-text-secondary) hover:bg-(--ui-bg-tertiary) hover:text-(--ui-text-primary)'

  return (
    <div className="flex h-full items-center gap-1 px-2 [-webkit-app-region:no-drag]">
      <Tip label="Home">
        <span
          className="px-1 text-[0.8125rem] font-bold tracking-[0.2em] text-(--ui-text-primary)"
          data-slot="spqr_titlebar_mark"
        >
          SPQR
        </span>
      </Tip>
      <button className={link} onClick={openSpqrHome} type="button">
        Forum
      </button>
      <button className={link} onClick={() => host.navigate('/bridge-console')} type="button">
        Workflow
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

    // The left column's bottom band: one group chat, a chat per member, and a
    // single composer (the chat dock in the home sketch). It closes the column
    // under the BOTS band, so sessions stay on top and the composer keeps the
    // bottom edge.
    ctx.register({
      id: 'commons',
      area: 'panes',
      title: 'Chats',
      data: {
        placement: 'left',
        width: '300px',
        collapsible: true,
        dock: { pane: 'hermes-bots:pane', pos: 'bottom' }
      },
      render: () => <ChatDock />
    })

    // The Bridge's hierarchy belongs in the sidebar menu, not the centre: the
    // emperor's throne over the fixed positions and their grapevines, as a tab
    // in the SESSIONS | SPQR strip. Enforcing the dock also reclaims the
    // centre from an install that still splits Workflow out beside the
    // workspace.
    ctx.register({
      id: 'workflow',
      area: 'panes',
      title: 'Workflow',
      data: {
        placement: 'left',
        width: '300px',
        collapsible: true,
        dock: { pane: 'sessions', pos: 'center', enforce: true }
      },
      render: () => <WorkflowPane />
    })

    // Furthest-right column (per the home sketch): the Library of Alexandria on
    // top, the Feynman terminal (running `feynman`) filling the space below.
    // Keep its established outside anchor beyond the core Files/SPQR pane. The
    // workflow fills the workspace-adjacent column that this move vacated.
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
        data: { codicon: 'broadcast', label: 'Workflow', path: '/bridge-console' }
      })
    }

    nav()
    ctx.i18n.onLocaleChange(nav)
    ctx.register({
      id: 'titlebar',
      area: TITLEBAR_AREAS.left,
      order: 50,
      render: () => <SpqrTitlebar memory={ctx.i18n.t('title')} />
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
