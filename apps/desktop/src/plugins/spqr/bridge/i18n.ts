import { type PluginI18n, usePluginI18n } from '@hermes/plugin-sdk'

// Same plugin id as shared memory; bridge strings live under `bridge.` so keys never collide.
const namespace = 'spqr'

const en = {
  title: 'Bridge',
  subtitle: 'Assign bridge agents to positions, connect grapevines, and direct work.',
  refresh: 'Refresh',
  daemonUp: 'Bridge daemon running',
  daemonDown: 'Bridge daemon not running. Start it with: systemctl --user start spqr-bridge',
  turnOff: 'Turn bridge off',
  turnOn: 'Turn bridge on',
  stopping: 'Stopping…',
  startingDaemon: 'Starting…',
  stopWarning: 'Turning off the shared bridge stops the daemon and interrupts active SPQR jobs.',
  scriptMissing: 'Cannot find scripts/spqr-v2. Set SPQR_REPO to the SPQR folder. Looked in:',
  noSlots: 'No slot tokens found. Issue one with spqr_bridge.slot new. Looked in:',
  giveTask: 'Give task',
  loading: 'Connecting…',
  enabled: 'ready',
  disabled: 'disabled',
  taskFor: 'Task',
  pickMember: 'Choose a position connected directly to the Delegator to prepare a task.',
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
