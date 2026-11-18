/**
 * SPQR owns the app experience for agent tasks, Colosseum rooms, the Forum chat, and shared memory.
 * Keep these features inside this plugin so source adapted from upstream projects
 * stays isolated and easier to update.
 *
 * Pages: Home (/bridge), Bridge console (/bridge-console), and Library of Alexandria.
 */

import './command.css'

import { host, type HermesPlugin, ROUTES_AREA, SIDEBAR_NAV_AREA, STATUSBAR_AREAS, TITLEBAR_AREAS, Tip } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { raiseSpqrWindow } from '@/components/pane-shell/tree/spqr-floating-state'
import { setSpqrWindowHidden, setTreePaneHidden, showAllHiddenSpqrWindows } from '@/components/pane-shell/tree/store'
import { SettingsView } from '@/app/settings'
import { runtimeTranslations } from '@/i18n'
import { isSpqrProduct } from '@/store/spqr-launch-splash'

import { BridgeView } from './bridge/BridgeView'
import { registerBridgeLocales } from './bridge/i18n'
import { $forumBoard, forumUnreadCount } from './chat/board'
import { ForumBoard } from './chat/ForumBoard'
import { FeynmanColumn, LibraryColumn } from './Columns'
import { PartyPane } from './CommandPane'
import { ObsidianGraph } from '@/app/graph/obsidian-graph'

import { HomeView } from './HomeView'
import { ForumLevelView } from './game/ForumLevelView'
import { registerMemoryLocales } from './memory/i18n'
import { LibrarySettings } from './memory/LibrarySettings'
import { SpqrSetupSettings } from './onboarding/SpqrSetupSettings'
import { LibraryPane } from './LibraryPane'
import { AllSettingsPane } from './AllSettingsPane'
import { ForumPane } from './ForumPane'

import { MemoryView } from './memory/MemoryView'
import { startRomanNumerals } from './numerals'
import { applySpqrWording } from './wording'
import { WorkflowPane } from './workflow/WorkflowPane'
import {
  restoreSettingsWindowVisibility,
  SETTINGS_WINDOWS,
  settingsWindowPaneId,
  SettingsWindow
} from './settings-windows'

// Before the first render, so every screen reads SPQR from the start.
applySpqrWording()

function SpqrMarker() {
  return (
    <Tip label="SPQR">
      <span className="inline-flex h-full items-center px-1.5 text-[0.6875rem] text-(--ui-text-tertiary)">SPQR</span>
    </Tip>
  )
}

/** The Forum pane stays mounted while hidden; it only marks posts read while on screen. */
function ForumBoardPane() {
  return <ForumBoard visible={useStore(host.paneVisibility('spqr:everyone'))} />
}

/** The Forum's door carries Jimmy's unread count. */
function ForumMenu() {
  const unread = forumUnreadCount(useStore($forumBoard))

  return <WindowMenu badge={unread} label="Forum" paneId="spqr:everyone" />
}

/** A titlebar door onto one SPQR window: clicking reveals it; its dropdown
 *  menu offers hide/show for that specific window. */
function WindowMenu({ label, paneId, badge = 0 }: { label: string; paneId: string; badge?: number }) {
  const shown = useStore(host.paneVisibility(paneId))

  const toggle = (event: Event) => {
    event.preventDefault()
    if (shown) {
      // Remembered across launches, like the window's own Hide button.
      setSpqrWindowHidden(paneId, true)
    } else {
      host.revealPane(paneId)
      setTreePaneHidden(paneId, false)
      raiseSpqrWindow(paneId)
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className="rounded px-2 py-0.5 text-[0.75rem] text-(--ui-text-secondary) hover:bg-(--ui-bg-tertiary) hover:text-(--ui-text-primary) [-webkit-app-region:no-drag]"
          type="button"
        >
          {badge ? `${label} · ${badge}` : label}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={toggle}>
          {shown ? `Hide ${label}` : `Show ${label}`}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}



/** Every window door in the header, in order. Settings opens over the others,
 *  so Show all leaves it to its own door. */
const SHOW_ALL_PANE_IDS = [
  'workspace', 'sessions', 'spqr:command', 'spqr:forum', 'spqr:bridge', 'spqr:workflow',
  'spqr:everyone', 'spqr:chats', 'spqr:feynman', 'spqr:spqr:graph', 'hermes-bots:pane'
] as const

/** One click brings every SPQR window back and clears the remembered hides. */
function ShowAllButton() {
  return (
    <button
      className="rounded px-2 py-0.5 text-[0.75rem] text-(--ui-text-secondary) hover:bg-(--ui-bg-tertiary) hover:text-(--ui-text-primary) [-webkit-app-region:no-drag]"
      onClick={() => {
        showAllHiddenSpqrWindows()
        SHOW_ALL_PANE_IDS.forEach(id => {
          host.revealPane(id)
          setTreePaneHidden(id, false)
        })
      }}
      type="button"
    >
      Show all
    </button>
  )
}

const plugin: HermesPlugin = {
  id: 'spqr',
  name: 'SPQR',
  description: 'SPQR: agent tasks, Colosseum rooms, the Forum chat, and shared memory.',
  defaultEnabled: true,
  register(ctx) {
    registerMemoryLocales(ctx.i18n)
    ctx.registerSettingsPage({ id: 'library', title: 'Library of Alexandria', icon: 'library', render: () => <LibrarySettings /> })
    ctx.registerSettingsPage({ id: 'setup', title: 'SPQR setup', icon: 'settings-gear', render: () => <SpqrSetupSettings /> })
    // Every number in the interface is a Roman numeral while the SPQR skin is on.
    startRomanNumerals(() => document.documentElement.dataset.hermesTheme === 'spqr')
    // Party controls share the left strip with the Colosseum menu.
    ctx.register({
      id: 'command',
      area: 'panes',
      title: 'PARTY',
      data: {
        placement: 'left',
        width: '300px',
        collapsible: true,
        hideOnly: true,
        dock: { pane: 'sessions', pos: 'center', enforce: true }
      },
      render: () => <PartyPane />
    })

    // Operational view of the same work shown spatially in the Colosseum. This
    // occupies the column vacated when Library/Feynman moved to the far edge.
    ctx.register({
      id: 'workflow',
      area: 'panes',
      title: 'Workflow',
      data: {
        placement: 'main',
        width: '260px',
        minWidth: '220px',
        maxWidth: '320px',
        dock: { pane: 'workspace', pos: 'right', enforce: true }
      },
      render: () => <WorkflowPane />
    })
    // No boot-time un-close: SPQR starts with the windows the user left. The
    // titlebar Workflow button (host.revealPane) brings a closed Workflow back.

    // Every SPQR window has its own door in the header, so a hidden window is
    // never lost: these are the ones the named buttons below do not cover.
    for (const door of [
      { id: 'home-button', label: 'Home', paneId: 'workspace', order: 18.5 },
      { id: 'rooms-button', label: 'Rooms', paneId: 'sessions', order: 18.7 },
      { id: 'party-button', label: 'Party', paneId: 'spqr:command', order: 18.9 },
      { id: 'graph-button', label: 'Graph', paneId: 'spqr:spqr:graph', order: 20.75 },
      { id: 'bots-button', label: 'Bots', paneId: 'hermes-bots:pane', order: 20.77 }
    ]) {
      ctx.register({
        id: door.id,
        area: TITLEBAR_AREAS.left,
        order: door.order,
        render: () => <WindowMenu label={door.label} paneId={door.paneId} />
      })
    }

    ctx.register({
      id: 'forum-button',
      area: TITLEBAR_AREAS.left,
      order: 19,
      render: () => <WindowMenu label="Colosseum" paneId="spqr:forum" />
    })
    ctx.register({
      id: 'bridge-button',
      area: TITLEBAR_AREAS.left,
      order: 20,
      render: () => <WindowMenu label="Bridge" paneId="spqr:bridge" />
    })
    ctx.register({
      id: 'workflow-button',
      area: TITLEBAR_AREAS.left,
      order: 20.2,
      render: () => <WindowMenu label="Workflow" paneId="spqr:workflow" />
    })
    ctx.register({
      id: 'chat-button',
      area: TITLEBAR_AREAS.left,
      order: 20.4,
      render: () => <ForumMenu />
    })
    ctx.register({
      id: 'library-button',
      area: TITLEBAR_AREAS.left,
      order: 20.6,
      render: () => <WindowMenu label="Library" paneId="spqr:chats" />
    })
    ctx.register({
      id: 'feynman-button',
      area: TITLEBAR_AREAS.left,
      order: 20.7,
      render: () => <WindowMenu label="Feynman" paneId="spqr:feynman" />
    })
    ctx.register({
      id: 'settings-button',
      area: TITLEBAR_AREAS.left,
      order: 20.8,
      render: () => <WindowMenu label="Settings" paneId="spqr:settings" />
    })
    ctx.register({
      id: 'show-all-button',
      area: TITLEBAR_AREAS.left,
      order: 20.9,
      render: () => <ShowAllButton />
    })

    // The Bridge console (Imperator, Body, tasks and jobs) as its own window.
    // It used to be a routed page reached from the sidebar's Workflow link,
    // which SPQR no longer shows. SPQR product only: in a docked layout it
    // stays the /bridge-console page it already is. It is not keep-alive, so
    // a hidden Bridge window unmounts and stops polling the daemon.
    if (isSpqrProduct()) {
      ctx.register({
        id: 'forum',
        area: 'panes',
        title: 'Colosseum',
        data: {
          placement: 'main',
          minWidth: '480px',
          minHeight: '320px',
          hideOnly: true
        },
        render: () => <ForumLevelView />
      })
      ctx.register({
        id: 'bridge',
        area: 'panes',
        title: 'Bridge',
        data: {
          placement: 'main',
          width: '880px',
          minWidth: '420px',
          minHeight: '320px',
          hideOnly: true,
          dock: { pane: 'spqr:workflow', pos: 'center', enforce: true }
        },
        render: () => <BridgeView />
      })

      const copy = runtimeTranslations().settings
      SETTINGS_WINDOWS.forEach(window => {
        const label = window.view.startsWith('config:')
          ? copy.sections[window.view.slice('config:'.length)] ?? window.title
          : window.labelKey
            ? copy.nav[window.labelKey as keyof typeof copy.nav] ?? window.title
            : window.title
        ctx.register({
          id: window.id,
          area: 'panes',
          title: `Settings · ${label}`,
          data: {
            placement: 'floating',
            anchor: 'center',
            width: 720,
            height: 560,
            minWidth: 420,
            minHeight: 320,
            hideOnly: true
          },
          render: () => <SettingsWindow plugin={window.plugin} view={window.view} />
        })
      })
      restoreSettingsWindowVisibility()
    }

    ctx.register({
      id: 'everyone',
      area: 'panes',
      title: 'Forum',
      data: {
        placement: 'main',
        height: '300px',
        minHeight: '180px',
        hideOnly: true,
        lifecycleKeepAlive: true,
        dock: { pane: 'workspace', pos: 'bottom', enforce: true }
      },
      render: () => <ForumBoardPane />
    })

    // The far-edge column of the home sketch, now two windows instead of one
    // stacked column: the Library of Alexandria on top, the Feynman terminal
    // (running `feynman`) below it. `chats` keeps its historical id so saved
    // geometry and the `tend-library` action still find the Library. The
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
      render: () => <LibraryColumn />
    })

    ctx.register({
      id: 'feynman',
      area: 'panes',
      title: 'Feynman',
      data: {
        placement: 'main',
        width: '300px',
        lifecycleKeepAlive: true,
        dock: { pane: 'spqr:chats', pos: 'bottom', enforce: true }
      },
      render: () => <FeynmanColumn />
    })

    // Obsidian-style graph pane — floating window of vault notes linked by [[wikilinks]].
    ctx.register({
      id: 'spqr:graph',
      area: 'panes',
      title: 'Graph',
      data: {
        placement: 'floating',
        anchor: 'top-right',
        width: 700,
        height: 500,
        lifecycleKeepAlive: true
      },
      render: () => <ObsidianGraph />
    })

    // Settings floating window.
    ctx.register({
      id: 'settings',
      area: 'panes',
      title: 'Settings',
      data: {
        placement: 'floating',
        anchor: 'center',
        width: 860,
        height: 600,
        hideOnly: true
      },
      render: () => <SettingsView onClose={() => setTreePaneHidden('spqr:settings', true)} />
    })
    if (isSpqrProduct()) {
      setTreePaneHidden('spqr:settings', true)
    }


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
      id: 'marker',
      area: STATUSBAR_AREAS.right,
      order: 120,
      render: () => <SpqrMarker />
    })
  }
}

export default plugin
