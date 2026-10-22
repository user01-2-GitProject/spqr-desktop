import { type PluginI18n, usePluginI18n } from '@hermes/plugin-sdk'

// Same plugin id as shared memory; bridge strings live under `bridge.` so keys never collide.
const namespace = 'spqr'

const en = {
  title: 'Bridge',
  subtitle: 'Every agent slot on the shared SPQR bridge. Delegate from any slot to the agents it may task.',
  refresh: 'Refresh',
  daemonUp: 'Bridge daemon running',
  daemonDown: 'Bridge daemon not running. Start it with: systemctl --user start spqr-bridge',
  scriptMissing: 'Cannot find scripts/spqr-v2. Set SPQR_REPO to the SPQR folder. Looked in:',
  noSlots: 'No slot tokens found. Issue one with spqr_bridge.slot new. Looked in:',
  slots: 'Slots',
  canTask: 'Can task',
  loading: 'Connecting…',
  enabled: 'ready',
  disabled: 'disabled',
  noAgents: 'This slot may not task any agent.',
  delegate: 'Delegate',
  from: 'From slot',
  to: 'To agent',
  task: 'Task',
  taskPlaceholder: 'Bounded instructions for the agent',
  workspace: 'Workspace (absolute path)',
  grant: 'Grant id (optional, for write)',
  write: 'Ask for write access (needs a grant)',
  start: 'Start task',
  starting: 'Starting…',
  jobs: 'Jobs',
  noJobs: 'Tasks you start here show up in this list.',
  cancel: 'Cancel',
  result: 'Result',
  error: 'Error',
  stderr: 'Agent stderr',
  close: 'Close'
}

export function registerBridgeLocales(i18n: Pick<PluginI18n, 'register'>): () => void {
  return i18n.register({ en: { bridge: en } })
}

export function useBridgeText(): (key: keyof typeof en) => string {
  const t = usePluginI18n(namespace)

  return key => t(`bridge.${key}`)
}
