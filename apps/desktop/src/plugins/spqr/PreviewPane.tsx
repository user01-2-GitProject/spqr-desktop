import './preview.css'

import { cn, host, icons } from '@hermes/plugin-sdk'
import { useStore } from '@nanostores/react'
import { type ReactNode, useEffect, useState } from 'react'

import { $forumBoard, type ForumBoard } from './chat/board'
import { $forumActiveEntityId, $forumEntities, forumRoomIdAt } from './game/entities'
import { FORUM_LOCATION_NAMES } from './game/model/forum'
import { $forumWorld } from './game/model/forum-store'
import { $forumCurrentRoom } from './game/navigation'
import { usePreviewText } from './preview/i18n'
import type { ShownKind } from './preview/shown-api'
import { ShownPage } from './preview/ShownPage'
import { $preview, $run, type PreviewResult, type PreviewTurn, type RunState } from './preview/state'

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

const KIND_ICONS: Record<ShownKind, typeof icons.Globe> = {
  html: icons.Globe,
  image: icons.ImageIcon,
  markdown: icons.FileText,
  pdf: icons.FileText
}

const nameOf = (file: string) => file.split('/').at(-1) ?? file

/** Who is at work, on what, and what changed: only what the engine knows. */
function Work({ turn }: { turn: null | PreviewTurn }) {
  const t = usePreviewText()
  const [open, setOpen] = useState(false)
  const state = turn?.state ?? 'idle'
  const total = turn?.changed.total ?? 0

  return (
    <header className="spqr-preview-head">
      <span className="spqr-preview-kicker">SPQR · Specula</span>
      <h3>
        <span data-spqr-arabic>{turn?.agent ?? t('window')}</span>
        {turn && (
          <span aria-live="polite" className="spqr-preview-state" data-state={state}>
            {t(`state_${state}`)}
          </span>
        )}
      </h3>
      {turn && (
        <>
          <div className="spqr-preview-turn">
            <p className="spqr-preview-task" data-spqr-arabic title={turn.task}>
              {turn.task}
            </p>
            <button
              aria-expanded={open}
              className="spqr-preview-changed"
              disabled={!total}
              onClick={() => setOpen(!open)}
              type="button"
            >
              {total > 0 && <icons.ChevronRight aria-hidden className={cn('size-3', open && 'rotate-90')} />}
              {total === 0 ? t('changedNone') : total === 1 ? t('changedOne') : t('changedMany', total)}
            </button>
          </div>
          {open && total > 0 && (
            <ul className="spqr-preview-files">
              {turn.changed.files.map(({ change, path }) => (
                <li key={path}>
                  <span data-spqr-arabic title={path}>{path}</span>
                  <small>{t(`change_${change}`)}</small>
                </li>
              ))}
              {total > turn.changed.files.length && <li>{t('allFiles', total - turn.changed.files.length)}</li>}
            </ul>
          )}
          {!turn.changed.complete && <small>{t('changedPartly')}</small>}
        </>
      )}
    </header>
  )
}

function Note({ body, title }: { body: string; title: string }) {
  return (
    <div className="spqr-preview-note">
      <span aria-hidden className="spqr-preview-mark" />
      <strong>{title}</strong>
      <p>{body}</p>
    </div>
  )
}

/** The chosen result, large, and the way back to the earlier ones. */
function Results({ project, results }: { project: string; results: PreviewResult[] }) {
  const t = usePreviewText()
  const visible = useStore(host.paneVisibility('spqr:preview'))
  // Until the user picks one, the newest is on screen; after that, news only shows a sign.
  const [picked, setPicked] = useState<null | { at: number; path: string }>(null)
  const [updates, setUpdates] = useState(0)

  // A window opened again, often because of its sign, starts with the newest.
  useEffect(() => {
    if (!visible) {
      setPicked(null)
    }
  }, [visible])

  const [newest] = results
  const shown = results.find(result => result.path === picked?.path) ?? newest
  const Icon = KIND_ICONS[shown.kind]

  return (
    <>
      <div className="spqr-preview-bar">
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span data-spqr-arabic title={shown.path}>{shown.path}</span>
        {updates > 0 && (
          <small className="spqr-preview-updated" key={updates}>
            {t('updated')}
          </small>
        )}
        {shown !== newest && (
          <button data-news={newest.at > (picked?.at ?? 0)} onClick={() => setPicked(null)} type="button">
            {t('latest')}
          </button>
        )}
      </div>
      {shown.needsBuild ? (
        <Note body={t('needsBuildBody')} title={t('needsBuildTitle')} />
      ) : visible ? (
        <ShownPage
          file={shown.path}
          key={shown.path}
          onUpdated={() => setUpdates(count => count + 1)}
          project={project}
        />
      ) : (
        <div className="spqr-preview-stage" />
      )}
      {results.length > 1 && (
        <nav aria-label={t('results')} className="spqr-preview-results">
          {results.map(result => {
            const Kind = KIND_ICONS[result.kind]

            return (
              <button
                aria-pressed={result === shown}
                key={result.path}
                onClick={() => {
                  setPicked(result === newest ? null : { at: newest.at, path: result.path })
                  setUpdates(0)
                }}
                title={result.path}
                type="button"
              >
                <Kind aria-hidden className="size-3 shrink-0" />
                <span data-spqr-arabic>{nameOf(result.path)}</span>
              </button>
            )
          })}
        </nav>
      )}
    </>
  )
}

/** Start and Stop for the project itself, and the project once it runs. */
function Running({ children, run, session }: { children: ReactNode; run: null | RunState; session: string }) {
  const t = usePreviewText()
  const visible = useStore(host.paneVisibility('spqr:preview'))
  const [refusal, setRefusal] = useState('')
  const [reloads, setReloads] = useState(0)

  const ask = (method: 'spqr.run.start' | 'spqr.run.stop') => {
    setRefusal('')
    void host.request(method, { session_id: session }).catch(error => setRefusal(String(error?.message ?? error)))
  }

  const failed = run?.status === 'failed'

  return (
    <>
      <div className="spqr-preview-bar">
        <icons.Globe aria-hidden className="size-3.5 shrink-0" />
        <span aria-live="polite">{!run ? t('startTitle') : run.status === 'failed' ? t('runFailedTitle') : t(`run_${run.status}`)}</span>
        {run?.status === 'running' && (
          <button onClick={() => setReloads(reloads + 1)} type="button">
            {t('reload')}
          </button>
        )}
        {run && !failed ? (
          <button onClick={() => ask('spqr.run.stop')} type="button">
            {t('stop')}
          </button>
        ) : (
          <button onClick={() => ask('spqr.run.start')} title={t('startBody')} type="button">
            {t('start')}
          </button>
        )}
      </div>
      {refusal && (
        <p className="spqr-preview-strip" role="alert">
          {refusal}
        </p>
      )}
      {!run ? (
        children
      ) : run.status !== 'running' ? (
        <div className="spqr-preview-note">
          {!failed && <span aria-hidden className="spqr-preview-mark" />}
          <p>{t(failed ? 'runFailedBody' : 'startBody')}</p>
          {run.log && (
            <pre className="spqr-preview-log" dir="ltr">
              {run.log.trim().split('\n').slice(-12).join('\n')}
            </pre>
          )}
          {failed && (
            <button onClick={() => ask('spqr.run.stop')} type="button">
              {t('stop')}
            </button>
          )}
        </div>
      ) : visible ? (
        <ShownPage key={`${run.id} ${reloads}`} run={run.id} />
      ) : (
        <div className="spqr-preview-stage" />
      )}
    </>
  )
}

/** What the unit selected in the Colosseum posted in the Forum. Closed until asked for. */
function ForumPosts() {
  const t = usePreviewText()
  const entities = useStore($forumEntities)
  const activeEntityId = useStore($forumActiveEntityId)
  const soloRoom = useStore($forumCurrentRoom)
  const forumWorld = useStore($forumWorld)
  const board = useStore($forumBoard)

  const entity =
    entities.find(candidate => candidate.id === activeEntityId && candidate.available) ??
    entities.find(candidate => candidate.available) ??
    null

  const roomId = entity ? forumRoomIdAt(entity.position) : soloRoom

  const roomName = roomId
    ? (forumWorld.presentationByZone[forumWorld.zoneIdByDesignId[roomId] ?? '']?.name ??
      FORUM_LOCATION_NAMES[roomId] ??
      roomId)
    : 'Colosseum'

  const posts = previewPosts(board, entity?.agentId ?? null, entity?.slot ?? null)

  return (
    <details className="spqr-preview-forum">
      <summary>
        <icons.ChevronRight aria-hidden className="size-3" />
        {t('forum')}
        <small>{entity ? `${entity.agentId} · ${roomName}` : roomName}</small>
      </summary>
      <div className="spqr-preview-feed">
        {posts.length ? (
          posts.map(post => (
            <article className="spqr-preview-post" key={post.id}>
              <header>
                <strong>{post.author}</strong>
                <small>
                  {post.topic} · {post.state}
                </small>
              </header>
              <p>{post.text}</p>
            </article>
          ))
        ) : (
          <p className="spqr-preview-empty">{t('forumEmpty')}</p>
        )}
      </div>
    </details>
  )
}

export function PreviewPane() {
  const t = usePreviewText()
  const state = useStore($preview)
  const run = useStore($run)

  const content =
    state?.project && state.results.length ? (
      <Results key={`${state.session_id} ${state.project}`} project={state.project} results={state.results} />
    ) : !state ? (
      <Note body={t('noChatBody')} title={t('noChatTitle')} />
    ) : state.starts ? (
      <Note body={t('startBody')} title={t('startTitle')} />
    ) : state.needs_build ? (
      <Note body={t('needsBuildBody')} title={t('needsBuildTitle')} />
    ) : (
      <Note body={t('emptyBody')} title={t('emptyTitle')} />
    )

  return (
    <section aria-label={t('window')} className="spqr-preview" data-slot="spqr_preview">
      <Work key={state?.session_id} turn={state?.turn ?? null} />
      {state?.starts ? (
        <Running
          key={`${state.session_id} run`}
          run={run?.project === state.project ? run : null}
          session={state.session_id}
        >
          {content}
        </Running>
      ) : (
        content
      )}
      <ForumPosts />
    </section>
  )
}
