import { roman } from './bridge/roman'

/** A reserved region of the SPQR layout whose design is still to come. */
export function Reserved({ label, slot }: { label: string; slot: string }) {
  return (
    <div className="spqr-reserved" data-slot={slot}>
      <span>{label}</span>
    </div>
  )
}

/**
 * SPQR's right column: the live group chat on top, four individual chats,
 * and the forum + research chat at the bottom. Layout only for now.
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
      <section className="spqr-chats-forum">
        <h4>Forum &amp; research</h4>
        <Reserved label="Forum + research chat" slot="spqr_forum" />
      </section>
    </div>
  )
}
