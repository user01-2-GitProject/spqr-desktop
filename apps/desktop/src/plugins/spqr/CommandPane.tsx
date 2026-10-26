import './command.css'

import { host } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'

import { $forumActiveEntityId, $forumEntities, forumRoomIdAt, selectForumEntity } from './game/entities'
import { FORUM_DESTINATIONS, FORUM_LOCATION_NAMES } from './game/model/forum'
import { navigateToForumRoom } from './game/navigation'

/** The left SPQR pane is the game's room menu and character roster. */
export function CommandPane() {
  const entities = useStore($forumEntities)
  const activeEntityId = useStore($forumActiveEntityId)
  const availableEntities = entities.filter(entity => entity.available)
  const activeEntity = availableEntities.find(entity => entity.id === activeEntityId)
  const currentRoom = activeEntity ? forumRoomIdAt(activeEntity.position) : null

  return (
    <nav aria-label="Game menu" className="spqr-cmd" data-slot="spqr_command">
      <section aria-label="Party" className="spqr-cmd-hermes" data-slot="spqr_hermes">
        <h4>Party</h4>
        {availableEntities.length
          ? <div className="spqr-hermes-roster">
            {availableEntities.map(entity => {
              const roomId = forumRoomIdAt(entity.position)

              return <button
                aria-pressed={entity.id === activeEntityId}
                className="spqr-hermes-agent"
                key={entity.id}
                onClick={() => selectForumEntity(entity.id)}
                type="button"
              >
                <span aria-hidden="true" className="spqr-hermes-agent-marker">●</span>
                <span><strong>{entity.agentId}</strong><small>{entity.slot} · {roomId ? FORUM_LOCATION_NAMES[roomId] : 'Forum'}</small></span>
                <small>{entity.taskState ?? 'idle'}</small>
              </button>
            })}
          </div>
          : <p className="spqr-hermes-empty">Enable an agent in SPQR Bridge to add a unit.</p>}
        <button
          className="spqr-cmd-conversations"
          onClick={() => host.revealPane('hermes-bots:pane')}
          title="Choose a Hermes one-to-one bot chat or group room"
          type="button"
        >
          Hermes conversations
        </button>
      </section>

      <section aria-label="Forum destinations" className="spqr-cmd-destinations">
        <h4>Forum</h4>
        <div className="spqr-cmd-scroll">
          {FORUM_DESTINATIONS.map(room => (
            <button
              aria-current={room.id === currentRoom ? 'location' : undefined}
              className="spqr-cmd-room"
              data-current={room.id === currentRoom || undefined}
              data-target={(activeEntity?.destination && forumRoomIdAt(activeEntity.destination) === room.id) || undefined}
              key={room.id}
              onClick={() => navigateToForumRoom(room.id)}
              title={room.role}
              type="button"
            >
              <span aria-hidden="true" className="spqr-cmd-room-marker">{room.id === currentRoom ? '●' : '○'}</span>
              <span>{room.name}</span>
            </button>
          ))}
        </div>
      </section>
    </nav>
  )
}
