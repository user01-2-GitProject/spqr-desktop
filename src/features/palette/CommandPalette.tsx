import { useEffect, useMemo, useRef, useState } from 'react'

import { go, newSession, openSession, togglePalette } from '@/state/actions'
import { boot } from '@/state/client'
import { NAV } from '@/state/nav'
import { useApp } from '@/state/store'

interface Cmd {
  id: string
  label: string
  hint?: string
  run(): void
}

/** Ctrl/Cmd+K. Add entries to `commands` to expose new actions. */
export function CommandPalette() {
  const open = useApp(s => s.paletteOpen)
  const sessions = useApp(s => s.sessions)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setQ('')
      setSel(0)
      setTimeout(() => input.current?.focus())
    }
  }, [open])

  const commands = useMemo<Cmd[]>(
    () => [
      { id: 'new', label: 'New chat', hint: 'Ctrl+N', run: () => void newSession() },
      ...NAV.map(n => ({ id: `go:${n.view}`, label: `Go to ${n.label}`, hint: `Ctrl+${n.key}`, run: () => go(n.view) })),
      { id: 'restart', label: 'Restart backend', run: () => void boot(true) },
      ...sessions.slice(0, 200).map(s => ({ id: `s:${s.id}`, label: s.title || s.preview || s.id, hint: 'session', run: () => void openSession(s) }))
    ],
    [sessions]
  )

  const shown = useMemo(() => {
    const needle = q.toLowerCase()

    return commands.filter(c => c.label.toLowerCase().includes(needle)).slice(0, 30)
  }, [commands, q])

  if (!open) {
    return null
  }

  const run = (c?: Cmd) => {
    if (c) {
      togglePalette(false)
      c.run()
    }
  }

  return (
    <div data-part="palette-backdrop" onMouseDown={() => togglePalette(false)}>
      <div aria-label="Command palette" aria-modal data-part="palette" onMouseDown={e => e.stopPropagation()} role="dialog">
        <input
          aria-label="Command"
          onChange={e => {
            setQ(e.target.value)
            setSel(0)
          }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setSel(i => Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))))
            } else if (e.key === 'Enter') {
              run(shown[sel])
            }
          }}
          placeholder="Type a command or session name"
          ref={input}
          value={q}
        />
        <ul role="listbox">
          {shown.map((c, i) => (
            <li aria-selected={i === sel} key={c.id} onClick={() => run(c)} role="option">
              <span>{c.label}</span>
              {c.hint && <small>{c.hint}</small>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
