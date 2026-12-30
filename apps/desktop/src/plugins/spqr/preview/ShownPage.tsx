import { useEffect, useRef, useState } from 'react'

import { usePreviewText } from './i18n'
import type { ShownRefusal } from './shown-api'

type Trouble = 'crashed' | ShownRefusal

type ShownPageProps = { onUpdated?: () => void } & ({ file: string; project: string } | { run: string })

/**
 * One file of the project, or the project while it runs, in the locked page the main process keeps
 * for it. A file's page reloads by itself when the file, or anything it loaded, changes.
 */
export function ShownPage({ onUpdated, ...source }: ShownPageProps) {
  const run = 'run' in source ? source.run : null
  const { file, project } = 'run' in source ? { file: '', project: '' } : source
  const t = usePreviewText()
  const stage = useRef<HTMLDivElement>(null)
  const updated = useRef(onUpdated)
  const [trouble, setTrouble] = useState<null | Trouble>(null)
  const [blocked, setBlocked] = useState<string[]>([])
  const [link, setLink] = useState(false)
  const [attempt, setAttempt] = useState(0)

  updated.current = onUpdated

  useEffect(() => {
    const api = window.spqrDesktop?.shown

    if (!api) {
      return
    }

    let id = ''
    let closed = false
    let view: HTMLElement | null = null

    setTrouble(null)
    setBlocked([])
    setLink(false)

    const stop = api.onEvent(event => {
      if (event.id !== id) {
        return
      }

      if (event.type === 'blocked') {
        setBlocked(hosts => (hosts.includes(event.host) || hosts.length > 9 ? hosts : [...hosts, event.host]))
      } else if (event.type === 'link') {
        setLink(true)
      } else if (event.type === 'updated') {
        setTrouble(null)
        setBlocked([])
        setLink(false)
        updated.current?.()
      } else {
        setTrouble(event.type === 'gone' ? 'missing' : 'crashed')
      }
    })

    void (run ? api.openRunning(run) : api.open(project, file)).then(page => {
      if ('error' in page) {
        return closed || setTrouble(page.error)
      }

      if (closed) {
        return api.close(page.id)
      }

      id = page.id
      view = document.createElement('webview')
      view.setAttribute('partition', run ? 'spqr-run' : 'spqr-show')
      view.setAttribute('src', page.src)
      view.className = 'spqr-preview-page'
      stage.current?.append(view)
    })

    return () => {
      closed = true
      stop()
      view?.remove()

      if (id) {
        void api.close(id)
      }
    }
  }, [attempt, file, project, run])

  return (
    <div className="spqr-preview-stage">
      <div className="spqr-preview-page-host" hidden={trouble !== null} ref={stage} />
      {trouble && (
        <div className="spqr-preview-note" role="status">
          <strong>{t(`${trouble}Title`)}</strong>
          <p>{t(`${trouble}Body`)}</p>
          <button onClick={() => setAttempt(attempt + 1)} type="button">
            {t('tryAgain')}
          </button>
        </div>
      )}
      {!trouble && blocked.length > 0 && (
        <p className="spqr-preview-strip" role="status">
          {t('needsInternet')} <span data-spqr-arabic>{blocked.filter(Boolean).join(', ')}</span>
        </p>
      )}
      {!trouble && link && (
        <p className="spqr-preview-strip" role="status">
          {t('linkStays')}
        </p>
      )}
    </div>
  )
}
