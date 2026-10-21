import { useEffect, useState } from 'react'

import type { ModelProvider } from '@/lib/types'
import { modelOptions, setModel } from '@/state/actions'
import type { ChatState } from '@/state/store'

export function ModelPicker({ chat }: { chat: ChatState }) {
  const [open, setOpen] = useState(false)
  const [providers, setProviders] = useState<ModelProvider[]>([])
  const [filter, setFilter] = useState('')

  useEffect(() => {
    if (open && !providers.length) {
      void modelOptions(chat.id).then(setProviders).catch(() => setProviders([]))
    }
  }, [open, chat.id, providers.length])

  const q = filter.toLowerCase()

  return (
    <div data-open={open || undefined} data-part="model-picker">
      <button aria-expanded={open} disabled={chat.running} onClick={() => setOpen(o => !o)}>
        {chat.info.model || 'model'}
        {chat.info.provider ? ` · ${chat.info.provider}` : ''}
      </button>
      {open && (
        <div data-part="model-menu" role="dialog">
          <input autoFocus onChange={e => setFilter(e.target.value)} placeholder="Filter models" type="search" value={filter} />
          {providers.map(p => {
            const models = p.models.filter(m => !q || `${p.name} ${m}`.toLowerCase().includes(q))

            return models.length ? (
              <section key={p.slug}>
                <h4>{p.name}</h4>
                <ul>
                  {models.map(m => (
                    <li key={m}>
                      <button
                        aria-current={chat.info.model === m && chat.info.provider === p.slug ? 'true' : undefined}
                        onClick={() => {
                          setOpen(false)
                          void setModel(chat.id, m, p.slug)
                        }}
                      >
                        {m}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null
          })}
        </div>
      )}
    </div>
  )
}
