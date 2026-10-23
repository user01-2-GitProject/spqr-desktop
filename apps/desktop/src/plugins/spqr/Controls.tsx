import { ipcRenderer } from 'electron'
import { useState } from 'react'

/**
 * SPQR Control Bar: Bridge toggle (default off/safe), app shutdown, grape vines.
 */
export function ControlBar() {
  const [bridgeEnabled, setBridgeEnabled] = useState(false)
  const [grapevineMode, setGrapevineMode] = useState<'off' | 'on'>('off')

  const shutdown = () => {
    if (ipcRenderer) {
      ipcRenderer.invoke('quit-app')
    }
  }

  return (
    <div className="spqr-control-bar" data-slot="spqr_controls">
      <div className="spqr-control-group">
        <label className="spqr-control-toggle">
          <input
            type="checkbox"
            checked={bridgeEnabled}
            onChange={e => setBridgeEnabled(e.target.checked)}
            className="spqr-toggle-input"
          />
          <span className="spqr-toggle-label">Bridge</span>
          <span className={`spqr-toggle-status ${bridgeEnabled ? 'on' : 'off'}`}>
            {bridgeEnabled ? 'ON' : 'OFF'}
          </span>
        </label>
      </div>

      <div className="spqr-control-group">
        <label className="spqr-control-toggle">
          <input
            type="checkbox"
            checked={grapevineMode === 'on'}
            onChange={e => setGrapevineMode(e.target.checked ? 'on' : 'off')}
            className="spqr-toggle-input"
          />
          <span className="spqr-toggle-label">Vines</span>
          <span className={`spqr-toggle-status ${grapevineMode === 'on' ? 'on' : 'off'}`}>
            {grapevineMode === 'on' ? 'ON' : 'OFF'}
          </span>
        </label>
      </div>

      <button className="spqr-control-shutdown" onClick={shutdown} title="Shut down the app" type="button">
        <span className="spqr-shutdown-icon">⏻</span>
        <span className="spqr-shutdown-label">Shutdown</span>
      </button>
    </div>
  )
}
