/**
 * The only bridge between the sandboxed renderer and Node/Electron.
 * Keep it small; anything added here is reachable from page script.
 * Types live in src/lib/desktop.ts.
 */
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('hermesDesktop', {
  connection: () => ipcRenderer.invoke('hermes:connection'),
  restartBackend: () => ipcRenderer.invoke('hermes:restartBackend'),
  backendLog: () => ipcRenderer.invoke('hermes:backendLog'),
  pickFiles: (opts?: { images?: boolean }) => ipcRenderer.invoke('hermes:pickFiles', opts),
  pickDirectory: () => ipcRenderer.invoke('hermes:pickDirectory'),
  openExternal: (url: string) => ipcRenderer.invoke('hermes:openExternal', url),
  appInfo: () => ipcRenderer.invoke('hermes:appInfo')
})
