import { lazy, Suspense } from 'react'

import type { RosterRow } from '../../hermes-bots/types'

const Creator = lazy(async () => {
  const [{ CreateAgentDialog }, { useRoster }] = await Promise.all([
    import('../../hermes-bots/create-dialog'),
    import('../../hermes-bots/data')
  ])

  return {
    default: ({ onClose, onCreated }: { onClose: () => void; onCreated: (bot: RosterRow) => void }) => {
      const rosterQuery = useRoster()
      const roster = Array.isArray(rosterQuery.data?.profiles) ? rosterQuery.data.profiles : []

      return <CreateAgentDialog onClose={onClose} onCreated={onCreated} open openCanonicalChat={false} roster={roster} />
    }
  }
})

export function WorkflowBotCreator({ onClose, onCreated }: { onClose: () => void; onCreated: (bot: RosterRow) => void }) {
  return <Suspense fallback={null}><Creator onClose={onClose} onCreated={onCreated} /></Suspense>
}
