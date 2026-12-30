/** Bridge IPC for the trusted shell document only. The renderer never supplies paths or tokens. */
import type { BrowserWindow, Dialog, IpcMain, IpcMainInvokeEvent, MessageBoxOptions } from 'electron'

import { BridgeService, defaultBridgePaths } from './bridge-service'

export function registerBridgeIpc(
  ipc: Pick<IpcMain, 'handle'>,
  stateDir: string,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  { dialog, windowFor }: { dialog: Pick<Dialog, 'showMessageBox'>; windowFor: (event: IpcMainInvokeEvent) => BrowserWindow | null },
  service = new BridgeService(defaultBridgePaths(), stateDir)
) {
  const handle = (channel: string, operation: (input: unknown, event: IpcMainInvokeEvent) => unknown) => {
    ipc.handle(channel, (event, input) => {
      if (!trusted(event)) {throw new Error('bridge_access_denied')}

      return operation(input, event)
    })
  }

  handle('spqr:bridge:status', () => service.status())
  handle('spqr:bridge:set-enabled', input => service.setDaemonEnabled((input as { enabled?: unknown })?.enabled))
  handle('spqr:bridge:agents', input => service.agents((input as { slot?: unknown })?.slot))
  handle('spqr:bridge:forum-teams', () => service.forumRoomTeams())
  handle('spqr:bridge:set-forum-team-member', input => service.setForumRoomTeamMember(input))
  handle('spqr:bridge:start', input => service.start(input))
  handle('spqr:bridge:start-forum-task', input => service.startForumTask(input))
  handle('spqr:bridge:get', input => service.get(input))
  handle('spqr:bridge:cancel', input => service.cancel(input))
  handle('spqr:bridge:jobs', () => service.listedJobs())
  handle('spqr:bridge:unread-job-slots', () => service.unreadJobSlots())
  handle('spqr:bridge:forum-write', input => service.writeForumTopic(input))
  handle('spqr:agents:list', () => service.agentSwitches())
  handle('spqr:agents:set', (input, event) => service.setAgentSwitch(input, async agent => {
    const question: MessageBoxOptions = {
      type: 'warning',
      message: `Turn on ${agent}?`,
      detail: `Rubicon can not lock ${agent} into one folder. A job for ${agent} runs with your own rights: it can read, change and delete your files, use your saved logins and reach your network. Turn it on only if you accept that for every job it gets.`,
      buttons: ['Keep it off', 'Turn it on'],
      cancelId: 0,
      defaultId: 0
    }
    const window = windowFor(event)
    const { response } = await (window ? dialog.showMessageBox(window, question) : dialog.showMessageBox(question))

    return response === 1
  }))

  return service
}
