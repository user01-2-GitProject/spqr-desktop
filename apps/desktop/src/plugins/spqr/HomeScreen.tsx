import { roman } from './bridge/roman'
import { Reserved } from './Columns'
import { ControlBar } from './Controls'

/**
 * SPQR Home Screen: central stage with all panes visible
 * Layout: left sidebar (blanked), central STAR SPQR stage, bottom chats/work,
 * right rail with Work/Bursts (pfp strip), Files, Library, and Feynman bust.
 */
export function HomeScreen() {
  return (
    <div className="spqr-home-container">
      <div className="spqr-home" data-slot="spqr_home">
      {/* Left sidebar: blank for game assets */}
      <aside className="spqr-home-left" data-slot="spqr_home_left">
        <Reserved label="Game assets" slot="spqr_game_assets" />
      </aside>

      {/* Central content area */}
      <main className="spqr-home-main">
        {/* Top: SPQR stage */}
        <section className="spqr-home-stage" data-slot="spqr_stage">
          <div className="spqr-stage-content">
            <h1 className="spqr-stage-title">STAR SPQR</h1>
            <div className="spqr-stage-area">
              <Reserved label="Central SPQR stage" slot="spqr_central_stage" />
            </div>
          </div>
        </section>

        {/* Bottom: Work/chat panes */}
        <section className="spqr-home-bottom">
          {/* Group chat and Work stream side by side */}
          <div className="spqr-home-top-row">
            <div className="spqr-home-group-chat">
              <h4>Group Chat</h4>
              <Reserved label="All agents, one room" slot="spqr_home_group_chat" />
            </div>
            <div className="spqr-home-work-stream">
              <h4>Work Stream</h4>
              <Reserved label="Work stream" slot="spqr_home_work_stream" />
            </div>
          </div>

          {/* Four 1-on-1 chats */}
          <div className="spqr-home-one-on-ones">
            {[1, 2, 3, 4].map(n => (
              <div className="spqr-home-one-on-one" key={n}>
                <h4>Chat {roman(n)}</h4>
                <Reserved label="Individual chat with agent" slot={`spqr_home_one_on_one_${n}`} />
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Right sidebar */}
      <aside className="spqr-home-right">
        {/* Work/Bursts with agent pfp strip at top */}
        <section className="spqr-home-work-bursts">
          <div className="spqr-work-pfp-strip" data-slot="spqr_work_pfp_strip">
            <Reserved label="Agent profile pictures" slot="spqr_work_pfp_strip" />
          </div>
          <h4>Work/Bursts</h4>
          <Reserved label="Work/Bursts tasks" slot="spqr_home_work_bursts" />
        </section>

        {/* Files */}
        <section className="spqr-home-files">
          <h4>Files</h4>
          <Reserved label="File library" slot="spqr_home_files" />
        </section>

        {/* Library */}
        <section className="spqr-home-library">
          <h4>Library</h4>
          <Reserved label="Library of Alexandria" slot="spqr_home_library" />
        </section>

        {/* Feynman bust */}
        <section className="spqr-home-bust">
          <figure className="spqr-bust-feynman" data-slot="spqr_bust_feynman">
            <img
              src={new URL('bridge/busts/art/feynman-front.webp', import.meta.url).href}
              alt="Richard Feynman bust"
              loading="lazy"
            />
            <figcaption>Feynman</figcaption>
          </figure>
        </section>
      </aside>
      </div>
      <ControlBar />
    </div>
  )
}
