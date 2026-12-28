import './preview.css'

import { useStore } from '@nanostores/react'

import { $forumBoard, type ForumBoard } from './chat/board'
import { $forumActiveEntityId, $forumEntities, forumRoomIdAt } from './game/entities'
import { FORUM_LOCATION_NAMES } from './game/model/forum'
import { $forumWorld } from './game/model/forum-store'
import { $forumCurrentRoom } from './game/navigation'

export type PreviewPost = {
  id: string
  author: string
  state: string
  text: string
  at: number
  topic: string
}

export function previewPosts(board: ForumBoard, agentId: string | null, slot: string | null, limit = 6): PreviewPost[] {
  const all = board.topics.flatMap(topic =>
    topic.posts.map(post => ({ id: post.id, author: post.author, state: post.state, text: post.text, at: post.at, topic: topic.title, slot: post.slot }))
  ).sort((a, b) => b.at - a.at)

  const mine = agentId ? all.filter(post => post.author === agentId || (slot !== null && post.slot === slot)) : []

  return (mine.length ? mine : all).slice(0, limit).map(({ slot: _slot, ...post }) => post)
}

export function PreviewPane() {
  const entities = useStore($forumEntities)
  const activeEntityId = useStore($forumActiveEntityId)
  const soloRoom = useStore($forumCurrentRoom)
  const forumWorld = useStore($forumWorld)
  const board = useStore($forumBoard)

  const entity = entities.find(candidate => candidate.id === activeEntityId && candidate.available)
    ?? entities.find(candidate => candidate.available)
    ?? null

  const roomId = entity ? forumRoomIdAt(entity.position) : soloRoom

  const roomName = roomId
    ? forumWorld.presentationByZone[forumWorld.zoneIdByDesignId[roomId] ?? '']?.name ?? FORUM_LOCATION_NAMES[roomId] ?? roomId
    : 'Colosseum'

  const posts = previewPosts(board, entity?.agentId ?? null, entity?.slot ?? null)
  const state = entity?.taskState ?? 'idle'

  return (
    <section aria-label="Preview" className="spqr-preview" data-slot="spqr_preview">
      <header className="spqr-preview-head" key={entity?.id ?? roomName}>
        <span className="spqr-preview-kicker">SPQR · Specula</span>
        <h3>{entity ? entity.agentId : roomName}</h3>
        <p>
          {entity ? `${entity.slot} · ${roomName}` : 'No unit selected'}
          <span className="spqr-preview-state" data-state={state}>{state}</span>
        </p>
        {entity?.route.length ? <small>On the march · {entity.route.length} steps</small> : null}
      </header>
      <div aria-live="polite" className="spqr-preview-feed">
        {posts.length
          ? posts.map(post => (
            <article className="spqr-preview-post" key={post.id}>
              <header>
                <strong>{post.author}</strong>
                <small>{post.topic} · {post.state}</small>
              </header>
              <p>{post.text}</p>
            </article>
          ))
          : <p className="spqr-preview-empty">Nothing from the Forum yet. Orders given in Praetorium land here as they move.</p>}
      </div>
    </section>
  )
}
