import './home.css'

import { useState } from 'react'

import { ForumLevelMap } from './game/ForumLevelMap'
import { ForumLevelView } from './game/ForumLevelView'
import { RoomTaskPanel } from './game/RoomTaskPanel'

const SECOND_VIEWERS = [
  { id: 'off', label: 'Off' },
  { id: 'forum-overview', label: 'Colosseum overview' }
]

/** The SPQR landing view: a stable mount point for the ported game renderer. */
export function HomeView() {
  const [secondViewer, setSecondViewer] = useState('off')
  const selectedViewer = SECOND_VIEWERS.find(viewer => viewer.id === secondViewer)

  return (
    <main className="spqr-home" data-slot="spqr_home">
      <header className="spqr-home-toolbar">
        <div className="spqr-home-heading">
          <span className="spqr-home-kicker">SPQR</span>
          <h1>Atrium</h1>
        </div>
        <label className="spqr-home-viewer-select">
          <span>Second viewer</span>
          <select
            aria-label="Second viewer"
            onChange={event => setSecondViewer(event.target.value)}
            value={secondViewer}
          >
            {SECOND_VIEWERS.map(viewer => <option key={viewer.id} value={viewer.id}>{viewer.label}</option>)}
          </select>
        </label>
      </header>

      <section aria-label="Main game viewer" className="spqr-home-stage">
        <div className="spqr-home-viewport" data-viewer="main">
          <ForumLevelView />
          {selectedViewer && selectedViewer.id !== 'off' && (
            <aside aria-label={`${selectedViewer.label} second viewer`} className="spqr-home-secondary-viewer">
              <div className="spqr-home-secondary-title">
                <span>SECOND VIEWER</span>
                <b>{selectedViewer.label}</b>
              </div>
              <div className="spqr-home-secondary-content">
                <ForumLevelMap />
              </div>
            </aside>
          )}
          <div className="spqr-home-viewer-footer">
            <span>MAIN VIEWER</span>
            <span>SPQR · PLAYABLE GEOMETRY SLICE</span>
          </div>
        </div>
      </section>
      <RoomTaskPanel />
    </main>
  )
}
