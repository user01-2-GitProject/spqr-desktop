/** The Bridge's Brain → Body arrangement, shared by the Bridge page and the SPQR workflow view. */

// Window-local presentation choice (which slot is the Brain, who fills the Body); not bridge authority.
const LAYOUT_KEY = 'spqr-bridge:hierarchy:v1'

/** Fired on window whenever the current arrangement or a task's arrangement is saved. */
export const LAYOUT_EVENT = 'spqr-bridge:layout'

export type Layout = { brain: string; body: string[] }

export function loadLayout(): Layout | null {
  try {
    const value = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null')

    if (value && typeof value.brain === 'string' && Array.isArray(value.body)) {
      return { brain: value.brain, body: value.body.filter((id: unknown) => typeof id === 'string') }
    }
  } catch {
    /* Storage can be unavailable; the page works without a remembered layout. */
  }

  return null
}

export function saveLayout(layout: Layout) {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout))
    window.dispatchEvent(new Event(LAYOUT_EVENT))
  } catch {
    /* Remembering the layout is a convenience only. */
  }
}

// Each task keeps the arrangement it was started with (1 → II + III for one
// task, 1 → II + IV + V for the next), so the workflow view can replay it.
const TASK_LAYOUTS_KEY = 'spqr-bridge:task-layouts:v1'

export function loadTaskLayouts(): Record<string, Layout> {
  try {
    const value = JSON.parse(localStorage.getItem(TASK_LAYOUTS_KEY) || '{}')

    return value && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}

export function rememberTaskLayout(taskId: string, layout: Layout) {
  try {
    const all = loadTaskLayouts()
    all[taskId] = { brain: layout.brain, body: [...layout.body] }
    localStorage.setItem(TASK_LAYOUTS_KEY, JSON.stringify(all))
    window.dispatchEvent(new Event(LAYOUT_EVENT))
  } catch {
    /* A forgotten arrangement only costs the replay. */
  }
}
