/**
 * Floating pane presentation.
 *
 * Classic `placement: 'floating'` contributions remain standalone HUD cards.
 * In SPQR the layout tree still owns pane existence and visibility, while this
 * layer presents every tree pane as a movable, resizable window. Keep-alive
 * bodies stay in their stable hosts; only their CSS anchors move.
 */

import { useStore } from '@nanostores/react'
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'

import { HUD_SURFACE } from '@/app/floating-hud'
import { TITLEBAR_HEIGHT } from '@/app/shell/titlebar'
import { useOnboardingChatActive } from '@/components/onboarding/first-run/assembly'
import { Codicon } from '@/components/ui/codicon'
import { ContribBoundary, ContribRender } from '@/contrib/react/boundary'
import { useContributions } from '@/contrib/react/use-contributions'
import type { Contribution } from '@/contrib/types'
import { LAYOUT_KEYS } from '@/lib/layout-persistence'
import type { Codec } from '@/lib/persisted'
import { cn } from '@/lib/utils'
import { modeLayout } from '@/store/interface-mode'

import { hiddenPaneProps, PaneLifecycleContext, PaneVisibleContext } from '../../pane-visibility'
import { $spqrFloatingVisible, $spqrFloatingWindowIds, SPQR_OVERLAY_WINDOW_IDS, SPQR_STABLE_WINDOW_IDS } from '../spqr-floating-state'
import { $hiddenTreePanes, closeTreePane, setSpqrWindowHidden, setTreePaneHidden } from '../store'

import {
  anchoredRect,
  clampFloatingRect,
  clampWindowRect,
  defaultSpqrRects,
  FLOATING_PLACEMENT,
  floatingPx,
  type FloatingRect,
  type FloatingViewport,
  moveFloatingRect,
  type ResizeEdge,
  resizeFloatingRect
} from './floating-rect'
import { KeepAlivePaneSlot, useStablePaneHosts } from './keep-alive-panes'
import { PaneBody } from './pane-body'
import { paneChrome } from './track-model'

const DEFAULT_SIZE = { width: 320, height: 240 }
const DEFAULT_MINIMUM = { width: 160, height: 120 }
// app/shell/statusbar-controls.tsx uses Tailwind h-5 (20px).
const STATUSBAR_HEIGHT = 20

interface StoredRect extends Partial<FloatingRect> {
  collapsed?: boolean
  z?: number
}

interface FloatingState {
  version: 4
  rects: Record<string, StoredRect>
}

/** The far-right windows the Library/Feynman split re-tiled. A v2 rect for
 *  `spqr:chats` is the OLD stacked column, which would land exactly on top of
 *  the new Feynman window; both are re-tiled once, together. */
const SPLIT_WINDOWS: readonly string[] = ['spqr:chats', 'spqr:feynman']

/** The left windows v4 re-tiled when the projects sidebar joined them: a v3 rect
 *  for `sessions` is the old Rooms window, which left no place for its new one. */
const LEFT_WINDOWS: readonly string[] = ['sessions', 'spqr:command']

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function normalizeRanks(rects: Record<string, StoredRect>): Record<string, StoredRect> {
  const ordered = Object.entries(rects).sort(([, a], [, b]) => (a.z ?? 0) - (b.z ?? 0))

  return Object.fromEntries(ordered.map(([id, rect], z) => [id, { ...rect, z }]))
}

/**
 * Back-to-front order of the rendered windows. A window with a saved rank keeps
 * it; one without (a pane that did not exist when the arrangement was saved)
 * is new, and a new window opens in FRONT — never hidden behind the rest.
 * Among unranked windows (a first launch has no ranks at all), `overlays` — the
 * windows that open over the default tile — sit in front of the tile windows.
 */
export function stackingOrder(
  windowIds: readonly string[],
  rects: Record<string, StoredRect>,
  overlays: ReadonlySet<string> = new Set()
): string[] {
  const ranked = (id: string) => finite(rects[id]?.z)

  return windowIds
    .map((id, index) => ({ id, index }))
    .sort((a, b) => {
      if (ranked(a.id) && ranked(b.id)) {
        return rects[a.id]!.z! - rects[b.id]!.z! || a.index - b.index
      }

      if (ranked(a.id) !== ranked(b.id)) {
        return ranked(a.id) ? -1 : 1
      }

      if (overlays.has(a.id) !== overlays.has(b.id)) {
        return overlays.has(a.id) ? 1 : -1
      }

      return a.index - b.index
    })
    .map(entry => entry.id)
}

/**
 * New ranks with `paneId` brought forward, or null when nothing changes.
 * `soft` (a tree activation, not a pointer or a titlebar door) stops short of
 * overlay windows that still have no rank: those stay unranked, and therefore
 * in front, until the user orders them by touching one.
 */
export function raisedRanks(
  windowIds: readonly string[],
  rects: Record<string, StoredRect>,
  paneId: string,
  overlays: ReadonlySet<string> = new Set(),
  soft = false
): Record<string, StoredRect> | null {
  const untouched = soft && !overlays.has(paneId)
    ? new Set(windowIds.filter(id => overlays.has(id) && !finite(rects[id]?.z)))
    : new Set<string>()

  const ordered = stackingOrder(windowIds, rects, overlays)
    .filter(id => id !== paneId && !untouched.has(id))
    .concat(paneId)

  if (ordered.every((id, z) => rects[id]?.z === z)) {
    return null
  }

  const next = { ...rects }
  ordered.forEach((id, z) => {
    next[id] = { ...next[id], z }
  })

  return next
}

const floatingCodec: Codec<FloatingState> = {
  decode(raw) {
    const parsed = JSON.parse(raw) as unknown

    const described = parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'rects' in parsed
      ? parsed as { rects?: unknown, version?: unknown }
      : { rects: parsed }

    const source = described.rects
    const rects: Record<string, StoredRect> = {}

    if (source && typeof source === 'object' && !Array.isArray(source)) {
      for (const [id, value] of Object.entries(source)) {
        if (!value || typeof value !== 'object') {
          continue
        }

        const entry = value as StoredRect
        const rect: StoredRect = {}

        if (finite(entry.x)) {rect.x = entry.x}

        if (finite(entry.y)) {rect.y = entry.y}

        if (finite(entry.width) && entry.width > 0) {rect.width = entry.width}

        if (finite(entry.height) && entry.height > 0) {rect.height = entry.height}

        if (finite(entry.z)) {rect.z = entry.z}

        if (entry.collapsed === true) {rect.collapsed = true}
        rects[id] = rect
      }
    }

    // v3 split the Library and the Feynman terminal into two windows. Their
    // shared v2 rect describes a column that no longer exists, so the first
    // read after the upgrade drops ONLY those two windows' geometry (their
    // stacking rank and collapse state survive) and everything else keeps the
    // exact place the user left it. Bounded on the version, so a later drag is
    // never mistaken for legacy state.
    const version = finite(described.version) ? described.version : 0

    for (const id of [...(version < 3 ? SPLIT_WINDOWS : []), ...(version < 4 ? LEFT_WINDOWS : [])]) {
      const rect = rects[id]

      if (rect) {
        delete rect.x
        delete rect.y
        delete rect.width
        delete rect.height
      }
    }

    return { version: 4, rects: normalizeRanks(rects) }
  },
  encode: value => JSON.stringify(value)
}

const $floatingState = modeLayout.atom<FloatingState>(
  LAYOUT_KEYS.floating,
  () => ({ version: 4, rects: {} }),
  floatingCodec,
  true
)

function persistFloatingState(state = $floatingState.get()) {
  modeLayout.write(LAYOUT_KEYS.floating, floatingCodec.encode(state))
}

function viewportNow(): FloatingViewport {
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    top: TITLEBAR_HEIGHT,
    bottom: STATUSBAR_HEIGHT
  }
}

function hasStoredGeometry(rect: StoredRect | undefined): rect is FloatingRect & StoredRect {
  return !!rect && finite(rect.x) && finite(rect.y) && finite(rect.width) && finite(rect.height)
}

function effectiveRect(stored: StoredRect | undefined, fallback: FloatingRect, viewport: FloatingViewport) {
  if (!stored || (!finite(stored.x) && !finite(stored.y))) {
    return clampWindowRect(fallback, viewport)
  }

  return clampWindowRect({
    x: finite(stored.x) ? stored.x : fallback.x,
    y: finite(stored.y) ? stored.y : fallback.y,
    width: finite(stored.width) ? stored.width : fallback.width,
    height: finite(stored.height) ? stored.height : fallback.height
  }, viewport)
}

function publishSet(store: { get(): ReadonlySet<string>; set(value: ReadonlySet<string>): void }, next: ReadonlySet<string>) {
  const current = store.get()

  if (current.size === next.size && [...current].every(id => next.has(id))) {
    return
  }

  store.set(next)
}

function isDynamicWindow(id: string) {
  return ['session-tile:', 'preview-tile:', 'route-tile:'].some(prefix => id.startsWith(prefix))
}

function hideSpqrWindow(id: string) {
  // Remembered across launches: SPQR starts with the windows the user left.
  setSpqrWindowHidden(id, true)

  if (id.startsWith('spqr:settings-')) {
    window.dispatchEvent(new CustomEvent('spqr:settings-window-hidden', { detail: id }))
  }
}

type Interaction = {
  edges?: ReadonlySet<ResizeEdge>
  pointerX: number
  pointerY: number
  start: FloatingRect
}

const handles: readonly [string, readonly ResizeEdge[], string][] = [
  ['n', ['n'], 'top-0 left-2 right-2 h-2 cursor-n-resize'],
  ['s', ['s'], 'bottom-0 left-2 right-2 h-2 cursor-s-resize'],
  ['w', ['w'], 'left-0 top-2 bottom-2 w-2 cursor-w-resize'],
  ['e', ['e'], 'right-0 top-2 bottom-2 w-2 cursor-e-resize'],
  ['nw', ['n', 'w'], 'left-0 top-0 h-3 w-3 cursor-nw-resize'],
  ['ne', ['n', 'e'], 'right-0 top-0 h-3 w-3 cursor-ne-resize'],
  ['sw', ['s', 'w'], 'left-0 bottom-0 h-3 w-3 cursor-sw-resize'],
  ['se', ['s', 'e'], 'right-0 bottom-0 h-3 w-3 cursor-se-resize']
]

interface FloatingPaneProps {
  pane: Contribution
  rect: FloatingRect
  otherRects: readonly FloatingRect[]
  spqr: boolean
  viewport: FloatingViewport
  windowIds: readonly string[]
  overlays: ReadonlySet<string>
  /** Bounded back-to-front rank among the rendered windows (see stackingOrder). */
  z: number
}

function FloatingPane({ pane, rect, otherRects, spqr, viewport, windowIds, overlays, z }: FloatingPaneProps) {
  const chrome = paneChrome(pane)
  const state = useStore($floatingState)
  const stored = state.rects[pane.id]
  const collapsed = stored?.collapsed ?? false
  const interaction = useRef<Interaction | null>(null)
  const stableHosts = useStablePaneHosts()
  const title = chrome.tabTitle?.() ?? pane.title ?? pane.id
  const titleText = chrome.tabTitleText?.() ?? pane.title ?? pane.id

  const minimum = {
    width: floatingPx(chrome.minWidth, DEFAULT_MINIMUM.width),
    height: floatingPx(chrome.minHeight, DEFAULT_MINIMUM.height)
  }

  const update = useCallback((next: StoredRect) => {
    const current = $floatingState.get()
    $floatingState.set({
      version: 4,
      rects: {
        ...current.rects,
        [pane.id]: { ...current.rects[pane.id], ...next }
      }
    })
  }, [pane.id])

  const raise = useCallback((soft = false) => {
    const current = $floatingState.get()
    const rects = raisedRanks(windowIds, current.rects, pane.id, overlays, soft)

    if (!rects) {
      return
    }

    const next = { version: 4 as const, rects }
    $floatingState.set(next)
    persistFloatingState(next)
  }, [overlays, pane.id, windowIds])

  useEffect(() => {
    const onRaise = (event: Event) => {
      if ((event as CustomEvent).detail === pane.id) {
        raise(event.type === 'spqr:floating-activate')
      }
    }

    window.addEventListener('spqr:floating-raise', onRaise)
    window.addEventListener('spqr:floating-activate', onRaise)

    return () => {
      window.removeEventListener('spqr:floating-raise', onRaise)
      window.removeEventListener('spqr:floating-activate', onRaise)
    }
  }, [pane.id, raise])

  const begin = (event: ReactPointerEvent<HTMLElement>, edges?: readonly ResizeEdge[]) => {
    if (!edges && (event.target as HTMLElement).closest('[data-floating-no-drag]')) {
      return
    }

    event.currentTarget.setPointerCapture(event.pointerId)
    interaction.current = {
      edges: edges ? new Set(edges) : undefined,
      pointerX: event.clientX,
      pointerY: event.clientY,
      start: rect
    }
    event.preventDefault()
  }

  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const active = interaction.current

    if (!active) {
      return
    }

    const dx = event.clientX - active.pointerX
    const dy = event.clientY - active.pointerY

    const next = active.edges
      ? resizeFloatingRect(active.start, active.edges, dx, dy, minimum, viewport, otherRects, !event.altKey)
      : spqr
        ? moveFloatingRect(active.start, dx, dy, viewport, otherRects, !event.altKey)
        : clampFloatingRect({ ...active.start, x: active.start.x + dx, y: active.start.y + dy }, viewport)

    update(next)
  }

  const end = (event: ReactPointerEvent<HTMLElement>) => {
    if (!interaction.current) {
      return
    }

    interaction.current = null
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    persistFloatingState()
  }

  const toggleCollapsed = () => {
    update({ collapsed: !collapsed })
    queueMicrotask(() => persistFloatingState())
  }

  const hide = () => {
    if (isDynamicWindow(pane.id)) {
      closeTreePane(pane.id)
    } else if (spqr) {
      hideSpqrWindow(pane.id)
    } else {
      setTreePaneHidden(pane.id, true)
    }

    persistFloatingState()
  }

  const body = stableHosts && chrome.lifecycleKeepAlive
    ? (
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <KeepAlivePaneSlot
          floatingAt={`${rect.x},${rect.y}`}
          floatingZ={z * 2 + 1}
          groupId={`floating:${pane.id}`}
          headerVisible
          paneId={pane.id}
          visible={!collapsed}
        />
      </div>
    )
    : (!collapsed || chrome.lifecycleKeepAlive) && (
      <PaneBody hidden={collapsed}>
        <div className="h-full overflow-auto" inert={collapsed || undefined} {...hiddenPaneProps(collapsed)}>
          <PaneLifecycleContext value={collapsed ? 'hot-hidden' : 'visible'}>
            <PaneVisibleContext value={!collapsed}>
              <ContribBoundary id={pane.id}>{pane.render && <ContribRender render={pane.render} />}</ContribBoundary>
            </PaneVisibleContext>
          </PaneLifecycleContext>
        </div>
      </PaneBody>
    )

  return (
    <div
      className={cn('pointer-events-auto fixed flex flex-col overflow-hidden', HUD_SURFACE)}
      data-floating-pane={pane.id}
      // A pointer is always a full raise; never forward the event as `soft`.
      onPointerDownCapture={() => raise()}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: collapsed ? undefined : rect.height,
        zIndex: z * 2
      }}
    >
      <header
        className="flex shrink-0 cursor-grab items-center justify-between gap-2 px-2.5 py-1.5 text-[0.6875rem] text-(--ui-text-secondary) select-none"
        onPointerDown={event => begin(event)}
        onPointerMove={move}
        onPointerUp={end}
        style={{ touchAction: 'none' }}
      >
        <span className="truncate font-medium">{title}</span>
        <span className="flex items-center" data-floating-no-drag="">
          {spqr && (
            <button
              aria-label={`Hide ${titleText}`}
              className="rounded p-0.5 hover:text-(--ui-text-primary)"
              onClick={hide}
              type="button"
            >
              <Codicon name="eye-closed" size="0.75rem" />
            </button>
          )}
          <button
            aria-label={`Collapse ${titleText}`}
            className="rounded p-0.5 hover:text-(--ui-text-primary)"
            onClick={toggleCollapsed}
            type="button"
          >
            <Codicon name={collapsed ? 'chevron-up' : 'chevron-down'} size="0.75rem" />
          </button>
        </span>
      </header>
      {body}
      {spqr && !collapsed && handles.map(([name, edges, classes]) => (
        <div
          aria-label={`Resize ${name}`}
          className={`absolute ${classes}`}
          data-floating-no-drag=""
          data-resize-handle={name}
          key={name}
          onPointerDown={event => begin(event, edges)}
          onPointerMove={move}
          onPointerUp={end}
          style={{ touchAction: 'none' }}
        />
      ))}
    </div>
  )
}

export function FloatingPanes({ treePaneIds }: { treePaneIds?: readonly string[] } = {}) {
  const panes = useContributions('panes')
  const hidden = useStore($hiddenTreePanes)
  const state = useStore($floatingState)
  const onboardingActive = useOnboardingChatActive()
  const stableHosts = useStablePaneHosts()
  const spqr = treePaneIds !== undefined
  const [viewport, setViewport] = useState(viewportNow)
  const treeIds = useMemo(() => new Set(treePaneIds), [treePaneIds])

  const floating = useMemo(
    () => panes.filter(pane =>
      // In SPQR every tree pane is a window, and so is a pane authored as a
      // classic floating card: it never enters the tree, but it must not vanish.
      (!onboardingActive || pane.id === 'spqr:settings-keys') &&
      !hidden.has(pane.id) &&
      (paneChrome(pane).placement === FLOATING_PLACEMENT || (spqr && treeIds.has(pane.id)))
    ),
    [hidden, onboardingActive, panes, spqr, treeIds]
  )

  const windowIds = useMemo(() => floating.map(pane => pane.id), [floating])

  // Classic floating cards keep their authored corner + size (anchoredRect
  // below); only tree panes take part in the SPQR default arrangement.
  const defaults = useMemo(
    () => spqr
      ? defaultSpqrRects(floating.filter(pane => paneChrome(pane).placement !== FLOATING_PLACEMENT).map(pane => pane.id), viewport)
      : {},
    [floating, spqr, viewport]
  )

  const overlays = useMemo(
    () => new Set([
      ...SPQR_OVERLAY_WINDOW_IDS,
      ...floating.filter(pane => paneChrome(pane).placement === FLOATING_PLACEMENT).map(pane => pane.id)
    ]),
    [floating]
  )

  const ranks = useMemo(
    () => Object.fromEntries(stackingOrder(windowIds, state.rects, overlays).map((id, rank) => [id, rank])),
    [overlays, state.rects, windowIds]
  )

  const rects = useMemo(() => Object.fromEntries(floating.map(pane => {
    const chrome = paneChrome(pane)

    const authored = {
      width: floatingPx(chrome.width, DEFAULT_SIZE.width),
      height: floatingPx(chrome.height, DEFAULT_SIZE.height)
    }

    let fallback = defaults[pane.id] ?? anchoredRect(chrome.anchor ?? 'top-right', authored, viewport)

    if (pane.id.startsWith('spqr:settings-')) {
      const index = floating.filter(item => item.id.startsWith('spqr:settings-')).findIndex(item => item.id === pane.id)
      fallback = clampWindowRect({ ...fallback, x: fallback.x + index * 28, y: fallback.y + index * 28 }, viewport)
    }

    return [pane.id, effectiveRect(state.rects[pane.id], fallback, viewport)]
  })), [defaults, floating, state.rects, viewport])

  useEffect(() => {
    const resize = () => {
      const nextViewport = viewportNow()

      // SPQR windows keep the rectangle the user gave them. A smaller app
      // window only clamps what is DRAWN (effectiveRect); writing the clamp
      // back would permanently squeeze a saved arrangement every time the
      // app window shrinks, and growing it again could never undo that.
      if (!spqr) {
        const current = $floatingState.get()

        const nextRects = Object.fromEntries(Object.entries(current.rects).map(([id, rect]) => [
          id,
          hasStoredGeometry(rect) ? { ...rect, ...clampWindowRect(rect, nextViewport) } : rect
        ]))

        const next = { version: 4 as const, rects: nextRects }

        $floatingState.set(next)
        persistFloatingState(next)
      }

      setViewport(nextViewport)
    }

    window.addEventListener('resize', resize)

    return () => window.removeEventListener('resize', resize)
  }, [spqr])

  const visibleKey = floating
    .filter(pane => !state.rects[pane.id]?.collapsed)
    .map(pane => pane.id)
    .sort()
    .join('\0')

  const menuIds = useMemo(() => {
    const registered = new Set(panes.map(pane => pane.id))

    return new Set([
      ...(treePaneIds ?? []),
      ...SPQR_STABLE_WINDOW_IDS.filter(id => registered.has(id)),
      ...panes.filter(pane => paneChrome(pane).placement === FLOATING_PLACEMENT).map(pane => pane.id)
    ])
  }, [panes, treePaneIds])

  const menuKey = [...menuIds].sort().join('\0')

  useEffect(() => {
    if (!spqr) {
      return
    }

    publishSet($spqrFloatingVisible, new Set(visibleKey ? visibleKey.split('\0') : []))
  }, [spqr, visibleKey])

  useEffect(() => {
    if (!spqr) {
      return
    }

    publishSet($spqrFloatingWindowIds, new Set(menuKey ? menuKey.split('\0') : []))
  }, [menuKey, spqr])

  useEffect(() => () => {
    if (spqr) {
      publishSet($spqrFloatingVisible, new Set())
      publishSet($spqrFloatingWindowIds, new Set())
    }
  }, [spqr])

  useEffect(() => {
    if (!spqr) {
      return
    }

    const reset = () => {
      const next = { version: 4 as const, rects: {} }
      $floatingState.set(next)
      persistFloatingState(next)
    }

    window.addEventListener('spqr:floating-reset', reset)

    return () => window.removeEventListener('spqr:floating-reset', reset)
  }, [spqr])

  useEffect(() => {
    const fold = (ids: readonly string[], collapsed: boolean) => {
      const current = $floatingState.get().rects
      const next = { version: 4 as const, rects: { ...current, ...Object.fromEntries(ids.map(id => [id, { ...current[id], collapsed }])) } }
      $floatingState.set(next)
      persistFloatingState(next)
    }

    const onFold = (event: Event) => {
      const folded = (event as CustomEvent<boolean>).detail
      fold(folded ? windowIds : Object.keys($floatingState.get().rects), folded)
    }

    const onOpen = (event: Event) => {
      const id = (event as CustomEvent<string>).detail
      const rects = raisedRanks(windowIds, $floatingState.get().rects, id, overlays)

      if (rects) {
        $floatingState.set({ version: 4, rects })
      }

      fold([id], false)
    }

    const onHide = () => windowIds.forEach(hideSpqrWindow)

    window.addEventListener('spqr:floating-hide', onHide)
    window.addEventListener('spqr:floating-fold', onFold)
    window.addEventListener('spqr:floating-open', onOpen)

    return () => {
      window.removeEventListener('spqr:floating-hide', onHide)
      window.removeEventListener('spqr:floating-fold', onFold)
      window.removeEventListener('spqr:floating-open', onOpen)
    }
  }, [overlays, windowIds])

  if (floating.length === 0) {
    return null
  }

  return (
    <div
      // With stable hosts the windows must join the hosts' stacking context
      // (the z-45 wrapper in KeepAlivePanes) so each host can interleave with
      // the windows around it. `position: fixed` always forms a stacking
      // context, even without a z-index, so this wrapper generates no box.
      className={spqr && stableHosts ? 'contents' : 'pointer-events-none fixed inset-0 z-45'}
      data-spqr-window-layer={spqr || undefined}
    >
      {floating.map(pane => (
        <FloatingPane
          key={pane.id}
          otherRects={windowIds.filter(id => id !== pane.id).map(id => rects[id]!)}
          overlays={overlays}
          pane={pane}
          rect={rects[pane.id]!}
          spqr={spqr}
          viewport={viewport}
          windowIds={windowIds}
          z={ranks[pane.id] ?? 0}
        />
      ))}
    </div>
  )
}
