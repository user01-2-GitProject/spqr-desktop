/** First-launch setup + Library IPC, for the trusted shell document only. */
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { BrowserWindow, Dialog, IpcMain, IpcMainInvokeEvent } from 'electron'

import { listLibrary } from './library-reader'
import { type RunResult, SetupService } from './setup-service'

/** Apps started from a desktop launcher often get a thin PATH; also look where user tools live. */
export function searchPath(env: NodeJS.ProcessEnv = process.env, home = env.HOME || os.homedir()): string[] {
  const extra = [
    path.join(home, '.local', 'bin'),
    path.join(home, '.cargo', 'bin'),
    path.join(home, '.local', 'share', 'mise', 'shims'),
    '/usr/local/bin',
    '/usr/bin'
  ]

  return [...new Set([...(env.PATH ?? '').split(path.delimiter).filter(Boolean), ...extra])]
}

export async function whichIn(command: string, dirs: string[]): Promise<string | null> {
  if (command.includes('/')) {return null}

  for (const dir of dirs) {
    const candidate = path.join(dir, command)

    try {
      await access(candidate, constants.X_OK)

      return candidate
    } catch {
      // keep looking
    }
  }

  return null
}

export function runProgram(command: string, args: string[], options: { cwd?: string; timeoutMs?: number } = {}, env: NodeJS.ProcessEnv = process.env): Promise<RunResult> {
  return new Promise(resolve => {
    execFile(
      command,
      args,
      { cwd: options.cwd, timeout: options.timeoutMs ?? 60_000, maxBuffer: 8 * 1024 * 1024, env: { ...env, PATH: searchPath(env).join(path.delimiter) } },
      (error, stdout, stderr) => {
        const code = error ? (typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? (error as unknown as { code: number }).code : 1) : 0

        resolve({ code, stdout: String(stdout), stderr: String(stderr || (error && !stderr ? error.message : '')) })
      }
    )
  })
}

export function registerSetupIpc(
  ipc: Pick<IpcMain, 'handle'>,
  options: {
    userData: string
    dialog: Pick<Dialog, 'showOpenDialog'>
    windowFor: (event: IpcMainInvokeEvent) => BrowserWindow | null
    onRepoChanged: (repo: string) => void
  },
  trusted: (event: IpcMainInvokeEvent) => boolean,
  service = new SetupService({
    userData: options.userData,
    run: (command, args, runOptions) => runProgram(command, args, runOptions),
    which: command => whichIn(command, searchPath()),
    onRepoChanged: options.onRepoChanged
  })
) {
  const handle = (channel: string, operation: (input: unknown, event: IpcMainInvokeEvent) => unknown) => {
    ipc.handle(channel, (event, input) => {
      if (!trusted(event)) {throw new Error('setup_access_denied')}

      return operation(input, event)
    })
  }

  handle('spqr:setup:status', () => service.status())
  handle('spqr:setup:choose-folder', async (input, event) => {
    const kind = (input as { kind?: unknown })?.kind
    const title = kind === 'library' ? 'Choose the Library of Alexandria folder' : 'Choose the SPQR Bridge folder'
    const window = options.windowFor(event)
    const dialogOptions = { title, properties: ['openDirectory' as const] }
    const result = window ? await options.dialog.showOpenDialog(window, dialogOptions) : await options.dialog.showOpenDialog(dialogOptions)

    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0]
  })
  handle('spqr:setup:set-bridge-repo', input => service.setBridgeRepo((input as { path?: unknown })?.path))
  handle('spqr:setup:install-bridge', () => service.installBridge())
  handle('spqr:setup:create-bridge-config', () => service.createBridgeConfig())
  handle('spqr:setup:install-service', () => service.installService())
  handle('spqr:setup:start-service', () => service.startService())
  handle('spqr:setup:connect-slot', input => service.connectSlot(input))
  handle('spqr:setup:set-library-path', input => service.setLibraryPath((input as { path?: unknown })?.path))
  handle('spqr:setup:complete', () => service.complete())
  handle('spqr:setup:reset', () => service.reset())
  handle('spqr:library:list', () => listLibrary(service.libraryPath()))

  return service
}
