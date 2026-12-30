/**
 * SPQR owns the app experience for agent tasks, Colosseum rooms, the Forum chat, and shared memory.
 * Keep these features inside this plugin so source adapted from upstream projects
 * stays isolated and easier to update.
 *
 * Pages: Home (/bridge), Bridge console (/bridge-console), and Library of Alexandria.
 */

import './command.css'

import {
  $hermesConnected,
  $hiddenSpqrWindows,
  $spqrFloatingVisible,
  $spqrFloatingWindowIds,
  foldSpqrWindows,
  type HermesPlugin,
  hideSpqrWindows,
  host,
  isSpqrProduct,
  ObsidianGraph,
  openFolderAsProject,
  openSpqrWindow,
  ROUTES_AREA,
  setSpqrWindowHidden,
  SettingsView,
  setTreePaneHidden,
  showAllHiddenSpqrWindows,
  SIDEBAR_NAV_AREA,
  SIDEBAR_NAV_PREFS_AREA,
  STATUSBAR_AREAS,
  Tip,
  TITLEBAR_AREAS,
  translateNow
} from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'
import { Suspense } from 'react'

import { registerBridgeLocales } from './bridge/i18n'
import { Praetorium } from './bridge/Praetorium'
import { $forumBoard, forumUnreadCount } from './chat/board'
import { ForumBoard } from './chat/ForumBoard'
import { FeynmanColumn, LibraryColumn } from './Columns'
import { PartyPane, ForumMenu as RoomsPane } from './CommandPane'
import { ForumLevelView } from './game/ForumLevelView'
import { HomeView } from './HomeView'
import { registerMemoryLocales } from './memory/i18n'
import { LibrarySettings } from './memory/LibrarySettings'
import { MemoryView } from './memory/MemoryView'
import { startRomanNumerals } from './numerals'
import { SpqrSetupSettings } from './onboarding/SpqrSetupSettings'
import { registerPreviewLocales } from './preview/i18n'
import { $unseenResults, followOpenChat } from './preview/state'
import { PreviewPane } from './PreviewPane'
import {
  listenForSettingsWindowRequests,
  restoreSettingsWindowVisibility,
  SETTINGS_WINDOWS,
  SettingsWindow
} from './settings-windows'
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

/** The Forum pane stays mounted while hidden; it only marks posts read while on screen. */
function ForumBoardPane() {
  return <ForumBoard visible={useStore(host.paneVisibility('spqr:everyone'))} />
}

/** The Forum's door carries Jimmy's unread count. */
function ForumMenu() {
  const unread = forumUnreadCount(useStore($forumBoard))

  return <WindowMenu badge={unread} label="Forum" paneId="spqr:everyone" />
}

/** Preview's door says when the open chat has a result the user has not looked at. */
function PreviewMenu() {
  return <WindowMenu badge={useStore($unseenResults)} label="Preview" paneId="spqr:preview" />
}

/** A titlebar door onto one SPQR window: one click shows it, the next hides it. */
function WindowMenu({ label, paneId, badge = 0 }: { label: string; paneId: string; badge?: number }) {
  const shown = useStore(host.paneVisibility(paneId))

  const toggle = () => {
    if (shown) {
      // Remembered across launches, like the window's own Hide button.
      setSpqrWindowHidden(paneId, true)
    } else {
      host.revealPane(paneId)
      setTreePaneHidden(paneId, false)
      openSpqrWindow(paneId)
    }
  }

  return (
    <button
      aria-pressed={shown}
      className="shrink-0 whitespace-nowrap rounded px-2 py-0.5 text-[0.75rem] max-[1000px]:px-1 text-(--ui-text-secondary) hover:bg-(--ui-bg-tertiary) hover:text-(--ui-text-primary) aria-pressed:text-(--ui-text-primary) [-webkit-app-region:no-drag]"
      onClick={toggle}
      title={shown ? `Hide ${label}` : `Show ${label}`}
      type="button"
    >
      {badge ? `${label} · ${badge}` : label}
    </button>
  )
}

/** Always in the header: picks a folder and makes it the current project. */
function OpenFolderButton() {
  const open = async () => {
    if (await openFolderAsProject()) {
      host.revealPane('sessions')
    }
  }

  return (
    <button
      className="shrink-0 whitespace-nowrap rounded border border-(--ui-stroke-secondary) px-2 py-0.5 text-[0.75rem] max-[1000px]:px-1 text-(--ui-text-primary) hover:bg-(--ui-bg-tertiary) [-webkit-app-region:no-drag]"
      onClick={() => void open()}
      title="Open a project folder"
      type="button"
    >
      Open folder
    </button>
  )
}

/** Every window door in the header, in order. Settings opens over the others,
 *  so Show all leaves it to its own door. */
const SHOW_ALL_PANE_IDS = [
  'workspace', 'spqr:atrium', 'sessions', 'spqr:rooms', 'spqr:command', 'spqr:forum', 'spqr:bridge',
  'spqr:everyone', 'spqr:chats', 'spqr:feynman', 'spqr:preview', 'spqr:spqr:graph', 'files'
] as const

/** One click opens every SPQR window; once they are all open, the next folds them to their title bars. */
function ShowAllButton() {
  const known = useStore($spqrFloatingWindowIds)
  const open = useStore($spqrFloatingVisible)
  const hidden = useStore($hiddenSpqrWindows)
  const hermes = useStore($hermesConnected)
  const doors = [...SHOW_ALL_PANE_IDS, ...(hermes ? ['hermes-bots:pane'] : [])].filter(id => known.has(id))
  const allOpen = doors.length > 0 && doors.every(id => open.has(id)) &&
    ![...hidden].some(id => id.startsWith('session-tile:') && known.has(id))

  return (
    <button
      className="shrink-0 whitespace-nowrap rounded px-2 py-0.5 text-[0.75rem] max-[1000px]:px-1 text-(--ui-text-secondary) hover:bg-(--ui-bg-tertiary) hover:text-(--ui-text-primary) [-webkit-app-region:no-drag]"
      onClick={() => {
        foldSpqrWindows(allOpen)

        if (allOpen) {
          return
        }

        showAllHiddenSpqrWindows()
        SHOW_ALL_PANE_IDS.forEach(id => {
          host.revealPane(id)
          setTreePaneHidden(id, false)
        })
      }}
      type="button"
    >
      {allOpen ? 'Collapse all' : 'Show all'}
    </button>
  )
}

function HideAllButton() {
  return (
    <button
      className="shrink-0 whitespace-nowrap rounded px-2 py-0.5 text-[0.75rem] max-[1000px]:px-1 text-(--ui-text-secondary) hover:bg-(--ui-bg-tertiary) hover:text-(--ui-text-primary) [-webkit-app-region:no-drag]"
      onClick={hideSpqrWindows}
      type="button"
    >
      Hide all
    </button>
  )
}

/** Windows that open over the Colosseum start closed once, until asked for. */
const INTRODUCED_KEYS = {
  'spqr:atrium': 'spqr:atrium-introduced:v1',
  'spqr:preview': 'spqr:preview-introduced:v1'
}

const plugin: HermesPlugin = {
  id: 'spqr',
  name: 'SPQR',
  description: 'SPQR: agent tasks, Colosseum rooms, the Forum chat, and shared memory.',
  defaultEnabled: true,
  register(ctx) {
    registerMemoryLocales(ctx.i18n)
    registerPreviewLocales(ctx.i18n)
    ctx.registerSettingsPage({ id: 'library', title: 'Library of Alexandria', icon: 'library', render: () => <LibrarySettings /> })
    ctx.registerSettingsPage({ id: 'setup', title: 'SPQR setup', icon: 'settings-gear', render: () => <SpqrSetupSettings /> })
    // Every number in the interface is a Roman numeral while the SPQR skin is on.
    startRomanNumerals(() => document.documentElement.dataset.hermesTheme === 'spqr')

    if (isSpqrProduct()) {
      ctx.register({
        id: 'open-folder-button',
        area: TITLEBAR_AREAS.left,
        order: 18,
        render: () => <OpenFolderButton />
      })
      // The header has a door to each of these; the sidebar keeps its room for chats.
      ctx.register({
        id: 'sidebar-nav',
        area: SIDEBAR_NAV_PREFS_AREA,
        data: { hide: ['spqr:shared-memory-nav', 'spqr:home-nav', 'spqr:bridge-nav'] }
      })
      ctx.register({
        id: 'rooms',
        area: 'panes',
        title: 'ROOMS',
        data: {
          placement: 'left',
          width: '300px',
          collapsible: true,
          hideOnly: true,
          dock: { pane: 'sessions', pos: 'center', enforce: true }
        },
        render: () => <RoomsPane />
      })
    }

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

    // No boot-time un-close: SPQR starts with the windows the user left.

    // Every SPQR window has its own door in the header, so a hidden window is
    // never lost: these are the ones the named buttons below do not cover.
    for (const door of [
      ...(isSpqrProduct()
        ? [
            { id: 'talk-button', label: 'Chat', paneId: 'workspace', order: 18.4 },
            { id: 'home-button', label: 'Atrium', paneId: 'spqr:atrium', order: 18.5 },
            { id: 'projects-button', label: 'Projects', paneId: 'sessions', order: 18.6 },
            { id: 'rooms-button', label: 'Rooms', paneId: 'spqr:rooms', order: 18.7 }
          ]
        : [
            { id: 'home-button', label: 'Atrium', paneId: 'workspace', order: 18.5 },
            { id: 'rooms-button', label: 'Rooms', paneId: 'sessions', order: 18.7 }
          ]),
      { id: 'party-button', label: 'Party', paneId: 'spqr:command', order: 18.9 },
      { id: 'graph-button', label: 'Graph', paneId: 'spqr:spqr:graph', order: 20.72 },
      { id: 'files-button', label: 'Files', paneId: 'files', order: 20.76 }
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
      render: () => <WindowMenu label="Praetorium" paneId="spqr:bridge" />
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
      render: () => <WindowMenu label="Varro" paneId="spqr:feynman" />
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
    ctx.register({
      id: 'hide-all-button',
      area: TITLEBAR_AREAS.left,
      order: 20.95,
      render: () => <HideAllButton />
    })

    // The Praetorium (chain of command, orders, jobs) as its own window. It
    // replaced the separate Bridge and Workflow windows and keeps the old
    // `spqr:bridge` id so saved geometry survives. SPQR product only: in a
    // docked layout it stays the /bridge-console page. It is not keep-alive, so
    // a hidden Praetorium unmounts and stops polling Rubicon.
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
        title: 'Praetorium',
        data: {
          placement: 'main',
          width: '1120px',
          minWidth: '420px',
          minHeight: '320px',
          hideOnly: true,
          dock: { pane: 'workspace', pos: 'right', enforce: true }
        },
        render: () => <Praetorium />
      })

      SETTINGS_WINDOWS.forEach(window => {
        const labelKey = window.view.startsWith('config:')
          ? `settings.sections.${window.view.slice('config:'.length)}`
          : `settings.nav.${window.labelKey}`

        const translated = translateNow(labelKey)
        const label = translated === labelKey ? window.title : translated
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
      ctx.onDispose(followOpenChat())

      for (const [paneId, key] of Object.entries(INTRODUCED_KEYS)) {
        if (!localStorage.getItem(key)) {
          localStorage.setItem(key, '1')
          setSpqrWindowHidden(paneId, true)
        }
      }

      ctx.register({
        id: 'atrium',
        area: 'panes',
        title: 'Atrium',
        data: {
          placement: 'main',
          minWidth: '320px',
          minHeight: '320px',
          hideOnly: true,
          dock: { pane: 'workspace', pos: 'right', enforce: true }
        },
        render: () => <HomeView />
      })
      ctx.register({
        id: 'preview',
        area: 'panes',
        title: 'Preview',
        data: {
          placement: 'main',
          width: '480px',
          minWidth: '280px',
          minHeight: '240px',
          hideOnly: true,
          lifecycleKeepAlive: true,
          dock: { pane: 'workspace', pos: 'right', enforce: true }
        },
        render: () => <PreviewPane />
      })
      ctx.register({
        id: 'preview-button',
        area: TITLEBAR_AREAS.left,
        order: 20.75,
        render: () => <PreviewMenu />
      })
      restoreSettingsWindowVisibility()
      listenForSettingsWindowRequests()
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
    // geometry and the `tend-library` action still find the Library.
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
      title: 'Varro',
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
        width: 480,
        height: 360,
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
      render: () => (
        <Suspense fallback={null}>
          <SettingsView onClose={() => setTreePaneHidden('spqr:settings', true)} />
        </Suspense>
      )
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

    if (!isSpqrProduct()) {
      ctx.register({
        id: 'home-page',
        area: ROUTES_AREA,
        data: { path: '/bridge' },
        render: () => <HomeView />
      })
    }

    ctx.register({
      id: 'bridge-page',
      area: ROUTES_AREA,
      data: { path: '/bridge-console' },
      render: () => <Praetorium />
    })

    const nav = () => {
      ctx.register({
        id: 'shared-memory-nav',
        area: SIDEBAR_NAV_AREA,
        order: 25,
        data: { codicon: 'references', label: ctx.i18n.t('title'), path: '/shared-memory' }
      })

      if (!isSpqrProduct()) {
        ctx.register({
          id: 'home-nav',
          area: SIDEBAR_NAV_AREA,
          order: 24,
          data: { codicon: 'home', label: 'Atrium', path: '/bridge' }
        })
      }

      ctx.register({
        id: 'bridge-nav',
        area: SIDEBAR_NAV_AREA,
        order: 27,
        data: { codicon: 'broadcast', label: 'Praetorium', path: '/bridge-console' }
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
