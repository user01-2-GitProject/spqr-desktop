import { useEffect, useRef } from 'react'

import { Markdown } from '@/components/Markdown'
import type { TimelineItem } from '@/state/store'

export function Timeline({ items }: { items: TimelineItem[] }) {
  const end = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  // Stick to bottom only when the user is already near it.
  useEffect(() => {
    const el = scroller.current

    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) {
      end.current?.scrollIntoView({ block: 'end' })
    }
  }, [items])

  return (
    <div aria-live="polite" data-part="timeline" ref={scroller}>
      {items.map(it => (
        <Item item={it} key={it.id} />
      ))}
      <div ref={end} />
    </div>
  )
}

function Item({ item }: { item: TimelineItem }) {
  switch (item.kind) {
    case 'user':
      return (
        <article data-part="msg" data-role="user">
          <Markdown text={item.text} />
          {item.attachments?.length ? <small>📎 {item.attachments.join(', ')}</small> : null}
        </article>
      )

    case 'assistant':
      return (
        <article data-part="msg" data-role="assistant" data-streaming={item.streaming || undefined}>
          {item.reasoning && (
            <details data-part="reasoning">
              <summary>Reasoning</summary>
              <pre>{item.reasoning}</pre>
            </details>
          )}
          {item.text && <Markdown text={item.text} />}
        </article>
      )

    case 'tool':
      return (
        <details data-part="tool" data-status={item.status}>
          <summary>
            <span data-part="tool-name">{item.name}</span>
            {item.context && <span data-part="tool-context">{item.context}</span>}
            {item.status === 'running' && <span data-part="tool-progress">{item.progress ?? 'running…'}</span>}
            {item.durationS != null && <span data-part="tool-duration">{item.durationS.toFixed(1)}s</span>}
          </summary>
          {item.summary && <p>{item.summary}</p>}
          {item.args && Object.keys(item.args).length > 0 && <pre data-part="tool-args">{JSON.stringify(item.args, null, 2)}</pre>}
          {item.diff && <pre data-part="tool-diff">{item.diff}</pre>}
          {item.resultText && <pre data-part="tool-result">{item.resultText}</pre>}
        </details>
      )

    case 'system':
      return (
        <div data-level={item.level} data-part="system" role={item.level === 'error' ? 'alert' : undefined}>
          <pre>{item.text}</pre>
        </div>
      )
  }
}
