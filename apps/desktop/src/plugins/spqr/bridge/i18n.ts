import { type PluginI18n, usePluginI18n } from '@hermes/plugin-sdk'

// Same plugin id as shared memory; bridge strings live under `bridge.` so keys never collide.
const namespace = 'spqr'

const en = {
  title: 'Praetorium',
  subtitle: 'Your chain of command: who leads, who helps, and the orders you give them.',
  daemonUp: 'Rubicon running',
  daemonDown: 'Rubicon is not running. Start it with: systemctl --user start spqr-bridge',
  turnOff: 'Turn Rubicon off',
  turnOn: 'Turn Rubicon on',
  stopping: 'Stopping…',
  startingDaemon: 'Starting…',
  stopWarning: 'Turning Rubicon off interrupts every running SPQR job.',
  keepRunning: 'Keep it running',
  scriptMissing: 'Cannot find scripts/spqr-v2. Set SPQR_REPO to the Rubicon folder. Looked in:',
  noSlots: 'No slot tokens found. Issue one with spqr_bridge.slot new. Looked in:',
  loading: 'Connecting…',
  enabled: 'ready',
  disabled: 'unavailable',
  orders: 'Orders',
  orderTo: 'Order goes to',
  order: 'Order',
  orderPlaceholder: 'What should they do? Be specific and bounded.',
  more: 'More options',
  workspace: 'Working folder (absolute path)',
  grant: 'Grant id (optional, for write)',
  write: 'Ask for write access (needs a grant)',
  start: 'Give order',
  starting: 'Sending…',
  jobs: 'Jobs',
  noJobs: 'Orders you give show up here.',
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
