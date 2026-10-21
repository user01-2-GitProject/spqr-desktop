import { useEffect, useRef, useState } from 'react'

import { desktop } from '@/lib/desktop'
import type { CompletionItem } from '@/lib/types'
import { attachImages, completeSlash, removeAttachment, send } from '@/state/actions'
import { type ChatState } from '@/state/store'

/** Per-chat drafts survive switching sessions. */
const drafts = new Map<string, string>()

export function Composer({ chat }: { chat: ChatState }) {
  const [text, setText] = useState(() => drafts.get(chat.id) ?? '')
  const [items, setItems] = useState<CompletionItem[]>([])
  const [sel, setSel] = useState(0)
  const [replaceFrom, setReplaceFrom] = useState(1)
  const accept = (it: CompletionItem) => setText(text.slice(0, replaceFrom) + it.text + ' ')
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    setText(drafts.get(chat.id) ?? '')
    ref.current?.focus()
  }, [chat.id])

  // Slash-command autocomplete straight from the gateway's catalogue.
  useEffect(() => {
    drafts.set(chat.id, text)

    if (!/^\/\S*$/.test(text)) {
      setItems([])

      return
    }

    let live = true
    void completeSlash(chat.id, text).then(r => {
      if (live) {
        setItems(r.items.slice(0, 12))
        setReplaceFrom(r.replaceFrom)
        setSel(0)
      }
    })

    return () => {
      live = false
    }
  }, [text, chat.id])

  const submit = () => {
    if (!text.trim() || chat.running) {
      return
    }

    void send(chat.id, text)
    setText('')
    drafts.delete(chat.id)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (items.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setSel(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)

        return
      }

      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault()
        accept(items[sel])

        return
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }


  return (
    <form
      data-part="composer"
      onSubmit={e => {
        e.preventDefault()
        submit()
      }}
    >
      {items.length > 0 && (
        <ul data-part="completions" role="listbox">
          {items.map((it, i) => (
            <li aria-selected={i === sel} key={it.text} onMouseDown={() => accept(it)} role="option">
              <span>{it.display ?? it.text}</span>
              {it.meta && <small>{it.meta}</small>}
            </li>
          ))}
        </ul>
      )}

      {chat.pendingAttachments.length > 0 && (
        <ul data-part="attachments">
          {chat.pendingAttachments.map(p => (
            <li key={p}>
              {p.split(/[\\/]/).pop()}
              <button aria-label="Remove attachment" onClick={() => removeAttachment(chat.id, p)} type="button">
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}

      <textarea
        aria-label="Message"
        onChange={e => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Message Hermes — / for commands, Shift+Enter for newline"
        ref={ref}
        rows={3}
        value={text}
      />

      <div data-part="composer-actions">
        <button
          onClick={async () => {
            const paths = await desktop.pickFiles({ images: true })

            if (paths.length) {
              void attachImages(chat.id, paths)
            }
          }}
          type="button"
        >
          Attach image
        </button>
        <button disabled={!text.trim() || chat.running} type="submit">
          Send
        </button>
      </div>
    </form>
  )
}
