import './home.css'

import { useState } from 'react'
import forumMap from './game/design/forum-map-v1.svg'
import forumArt from './game/design/assets/forum-concept-v1.png'

const SECOND_VIEWERS = [
  { id: 'off', label: 'Off' },
  { id: 'agent-one', label: 'Agent I' },
  { id: 'agent-two', label: 'Agent II' },
  { id: 'workflow', label: 'Workflow' }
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
          <h1>Home</h1>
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
          <figure className="spqr-home-forum-art">
            <img alt="Pixel-art concept of the Roman Forum command complex" src={forumArt} />
            <figcaption>
              <span>WORLD I · LEVEL DESIGN</span>
              <strong>The Forum</strong>
              <small>Five rooms · four connecting routes</small>
            </figcaption>
          </figure>
          <aside aria-label="The Forum room layout" className="spqr-home-forum-map">
            <img alt="Floor plan showing the atrium connected to four surrounding rooms" src={forumMap} />
          </aside>
          {selectedViewer && selectedViewer.id !== 'off' && (
            <aside aria-label={`${selectedViewer.label} second viewer`} className="spqr-home-secondary-viewer">
              <div className="spqr-home-secondary-title">
                <span>SECOND VIEWER</span>
                <b>{selectedViewer.label}</b>
              </div>
              <span className="spqr-home-secondary-placeholder">Viewer feed</span>
            </aside>
          )}
          <div className="spqr-home-viewer-footer">
            <span>MAIN VIEWER</span>
            <span>SPQR · CONCEPT PREVIEW</span>
          </div>
        </div>
      </section>
    </main>
  )
}
