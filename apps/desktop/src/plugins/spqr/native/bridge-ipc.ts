/** Bridge IPC for the trusted shell document only. The renderer never supplies paths or tokens. */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'

import { BridgeService, defaultBridgePaths } from './bridge-service'

export function registerBridgeIpc(
  ipc: Pick<IpcMain, 'handle'>,
  stateDir: string,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  service = new BridgeService(defaultBridgePaths(), stateDir)
) {
  const handle = (channel: string, operation: (input: unknown) => unknown) => {
    ipc.handle(channel, (event, input) => {
      if (!trusted(event)) {throw new Error('bridge_access_denied')}

      return operation(input)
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

  return service
}
