// Runs in every frame of a shown page, before the page's own scripts, and offers the page nothing:
// it only takes WebRTC away, which would look up names past the locked session (see shown-page.ts).
import { contextBridge } from 'electron'

contextBridge.executeInMainWorld({
  func: () => {
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
      Reflect.deleteProperty(window, name)
    }
  }
})
