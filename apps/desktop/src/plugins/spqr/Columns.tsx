import { host } from '@hermes/plugin-sdk'
import { useEffect, useState } from 'react'

import { FeynmanTerminal } from './FeynmanTerminal'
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
 * The furthest-right column (per the SPQR home sketch): the Library of
 * Alexandria on top, and the Feynman terminal filling the space below. The
 * terminal starts only when the user presses its launch button.
 */
export function ChatsColumn() {
  return (
    <div className="spqr-chats" data-slot="spqr_chats">
      <section className="spqr-chats-map">
        <h4>Library of Alexandria</h4>
        <MemoryMap />
      </section>
      <section className="spqr-chats-feynman">
        <h4>Feynman</h4>
        <FeynmanTerminal />
      </section>
    </div>
  )
}
