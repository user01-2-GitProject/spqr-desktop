import { atom } from 'nanostores'

import {
  loadWorkflowLayout,
  normalizeWorkflowLayout,
  saveWorkflowLayout,
  WORKFLOW_LAYOUT_EVENT,
  WORKFLOW_LAYOUT_KEY,
  type WorkflowLayout
} from './layout'

export const $workflowLayout = atom<WorkflowLayout>(loadWorkflowLayout())

export function updateWorkflowLayout(update: (current: WorkflowLayout) => WorkflowLayout) {
  const next = update($workflowLayout.get())

  if (next === $workflowLayout.get()) {return}
  $workflowLayout.set(next)
  saveWorkflowLayout(next)
}

let listening = false

export function startWorkflowLayoutSync() {
  if (listening || typeof window === 'undefined') {return}
  listening = true
  window.addEventListener(WORKFLOW_LAYOUT_EVENT, event => {
    const next = normalizeWorkflowLayout((event as CustomEvent).detail)

    if (next) {$workflowLayout.set(next)}
  })
  window.addEventListener('storage', event => {
    if (event.key !== WORKFLOW_LAYOUT_KEY) {return}
    let next: WorkflowLayout | null = null

    try {
      next = event.newValue ? normalizeWorkflowLayout(JSON.parse(event.newValue)) : null
    } catch {
      // A corrupted external write must not break the global event listener.
    }

    if (next) {$workflowLayout.set(next)}
  })
}

startWorkflowLayoutSync()
