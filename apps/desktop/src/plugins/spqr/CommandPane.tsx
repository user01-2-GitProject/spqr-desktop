import './command.css'

import { Button } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'
import { useEffect, useRef } from 'react'

import { AgentSwitches } from './bridge/AgentSwitches'
import { useSpqrRoster } from './bridge/roster'
import { SpqrBotsPane } from './bridge/SpqrBotsPane'
import type { BridgeApi } from './bridge/types'
import { $forumSealedRooms, canSealForumRoom, setForumRoomSealed } from './game/doors'
import { $forumActiveEntityId, $forumEntities, forumRoomIdAt, selectForumEntity, syncForumAgentRoster } from './game/entities'
import { FORUM_LOCATION_NAMES } from './game/model/forum'
import { $forumWorld } from './game/model/forum-store'
import { $forumCurrentRoom, navigateToForumRoom } from './game/navigation'

export function PartyPane() {
  const api = window.spqrDesktop?.bridge as BridgeApi | undefined
  const switches = window.spqrDesktop?.agentSwitches
  const switchList = useRef<HTMLElement>(null)
  const recruits = useRef<HTMLElement>(null)
  const roster = useSpqrRoster(api)
  const entities = useStore($forumEntities)
  const activeEntityId = useStore($forumActiveEntityId)
  const forumWorld = useStore($forumWorld)
  const availableEntities = entities.filter(entity => entity.available)
  useEffect(() => {
    if (!roster.status) {return}
    syncForumAgentRoster(roster.agents.filter(agent => agent.enabled).map(agent => ({ slot: agent.slot, agentId: agent.id })))
  }, [roster.agents, roster.status])
  const showRecruits = () => {
    recruits.current?.querySelector('details')?.setAttribute('open', '')
    recruits.current?.scrollIntoView()
  }

  return (
    <nav aria-label="Party menu" className="spqr-cmd" data-slot="spqr_command">
      <section aria-label="Party" className="spqr-cmd-hermes" data-slot="spqr_hermes">
        <h4>Party</h4>
        <div className="spqr-party-scroll">
          {availableEntities.length
            ? <div className="spqr-hermes-roster">
              {availableEntities.map(entity => {
                const roomId = forumRoomIdAt(entity.position)
                const roomZoneId = roomId ? forumWorld.zoneIdByDesignId[roomId] : undefined
                const roomName = roomId
                  ? forumWorld.presentationByZone[roomZoneId ?? '']?.name ?? FORUM_LOCATION_NAMES[roomId] ?? roomId
                  : 'Colosseum'
  
                return <button
                  aria-pressed={entity.id === activeEntityId}
                  className="spqr-hermes-agent"
                  key={entity.id}
                  onClick={() => selectForumEntity(entity.id)}
                  type="button"
                >
                  <span aria-hidden="true" className="spqr-hermes-agent-marker">●</span>
                  <span><strong>{entity.agentId}</strong><small>{entity.slot} · {roomName}</small></span>
                  <small>{entity.taskState ?? 'idle'}</small>
                </button>
              })}
            </div>
            : <p className="spqr-hermes-empty">Turn an agent on to add a unit.</p>}
          <SpqrBotsPane ref={recruits} />
          {switches && <AgentSwitches api={switches} onSwitched={() => void roster.refetch(true)} ref={switchList} />}
        </div>
        <div className="spqr-hermes-create">
          {switches && <Button className="flex-1" onClick={() => switchList.current?.scrollIntoView()} size="sm" variant="outline">Agents on or off</Button>}
          <Button className="flex-1" onClick={showRecruits} size="sm" variant="outline">Recruits</Button>
        </div>
      </section>
    </nav>
  )
}

export function ForumMenu() {
  const entities = useStore($forumEntities)
  const activeEntityId = useStore($forumActiveEntityId)
  const sealedRooms = useStore($forumSealedRooms)
  const soloRoom = useStore($forumCurrentRoom)
  const forumWorld = useStore($forumWorld)
  const destinations = Object.entries(forumWorld.zoneIdByDesignId)
    .filter(([, zoneId]) => forumWorld.presentationByZone[zoneId]?.kind !== 'corridor')
    .map(([id, zoneId]) => ({ id, name: forumWorld.presentationByZone[zoneId]?.name ?? id, role: forumWorld.presentationByZone[zoneId]?.role ?? 'editable room' }))
  const availableEntities = entities.filter(entity => entity.available)
  const activeEntity = availableEntities.find(entity => entity.id === activeEntityId)
  const currentRoom = activeEntity ? forumRoomIdAt(activeEntity.position) : null

  return (
    <nav aria-label="Colosseum menu" className="spqr-cmd" data-slot="spqr_forum_menu">
      <section aria-label="Colosseum destinations" className="spqr-cmd-destinations">
        <h4>Colosseum</h4>
        <div className="spqr-cmd-scroll">
          {destinations.map(room => {
            const isSealed = sealedRooms.includes(room.id)
            const occupied = availableEntities.length
              ? availableEntities.some(entity => forumRoomIdAt(entity.position) === room.id)
              : soloRoom === room.id
            const canToggle = canSealForumRoom(room.id) && (isSealed || !occupied)

            return (
              <div className="spqr-cmd-room-row" data-sealed={isSealed || undefined} key={room.id}>
                <button
                  aria-current={room.id === currentRoom ? 'location' : undefined}
                  aria-label={room.name}
                  className="spqr-cmd-room"
                  data-current={room.id === currentRoom || undefined}
                  data-target={(activeEntity?.destination && forumRoomIdAt(activeEntity.destination) === room.id) || undefined}
                  onClick={() => navigateToForumRoom(room.id)}
                  title={room.role}
                  type="button"
                >
                  <span aria-hidden="true" className="spqr-cmd-room-marker">{room.id === currentRoom ? '●' : '○'}</span>
                  <span>{room.name}</span>
                  {isSealed && <span className="spqr-cmd-room-sealed">Sealed</span>}
                </button>
                <button
                  aria-label={`${isSealed ? 'Unseal' : !canSealForumRoom(room.id) ? 'Trunk' : occupied ? 'Occupied' : 'Seal'} ${room.name}`}
                  aria-pressed={isSealed}
                  className="spqr-cmd-room-toggle"
                  disabled={!canToggle}
                  onClick={() => setForumRoomSealed(room.id, !isSealed)}
                  title={!canSealForumRoom(room.id) ? 'The central room stays open as the trunk room' : occupied && !isSealed ? 'Move every unit out before sealing this room' : `${isSealed ? 'Open' : 'Seal'} room airlock`}
                  type="button"
                >
                  {isSealed ? 'Unseal' : !canSealForumRoom(room.id) ? 'Trunk' : occupied ? 'Occupied' : 'Seal'}
                </button>
              </div>
            )
          })}
        </div>
      </section>
    </nav>
  )
}
