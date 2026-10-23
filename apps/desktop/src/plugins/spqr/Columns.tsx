import { host } from '@hermes/plugin-sdk'
import { useEffect, useState } from 'react'

import { roman } from './bridge/roman'
import { MemoryGraph } from './memory/MemoryGraph'
import type { MemoryApi, MemoryNote } from './memory/types'

/** A reserved region of the SPQR layout whose design is still to come. */
export function Reserved({ label, slot }: { label: string; slot: string }) {
  return (
    <div className="spqr-reserved" data-slot={slot}>
      <span>{label}</span>
    </div>
  )
}

/** The memory map: the shared-memory notes as a linked graph (Obsidian's graph view). */
function MemoryMap({ api = window.hermesDesktop?.sharedMemory }: { api?: MemoryApi }) {
  const [notes, setNotes] = useState<MemoryNote[]>([])

  useEffect(() => {
    let live = true

    void api
      ?.list()
      .then(result => live && setNotes(result.notes))
      .catch(() => undefined)

    return () => {
      live = false
    }
  }, [api])

  return (
    <div className="spqr-map">
      <MemoryGraph notes={notes} onSelect={() => host.navigate('/shared-memory')} selectedId={null} />
    </div>
  )
}

/**
 * The Forum (SPQR's right column): the live group chat on top, four
 * individual chats, and the memory map at the bottom. Chats are frames for now.
 */
export function ChatsColumn() {
  return (
    <div className="spqr-chats" data-slot="spqr_chats">
      <section className="spqr-chats-group">
        <h4>Live group chat</h4>
        <Reserved label="All bots, one room" slot="spqr_group_chat" />
      </section>
      {[1, 2, 3, 4].map(n => (
        <section className="spqr-chats-ind" key={n}>
          <h4>Chat {roman(n)}</h4>
          <Reserved label="Individual chat" slot={`spqr_ind_chat_${n}`} />
        </section>
      ))}
      <section className="spqr-chats-map">
        <h4>Library of Alexandria</h4>
        <MemoryMap />
      </section>
    </div>
  )
}
