import { Button } from '@hermes/plugin-sdk'
import { useState } from 'react'

import { openSpqrOnboarding } from './store'

export function SpqrSetupSettings() {
  const [error, setError] = useState('')

  const runAgain = async () => {
    const setup = window.spqrDesktop?.setup

    if (!setup) {
      setError('SPQR setup is unavailable in this build.')
      return
    }

    try {
      await setup.reset()
      setError('')
      openSpqrOnboarding(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  return (
    <section className="grid gap-3">
      <div>
        <h3 className="font-medium">SPQR setup</h3>
        <p className="text-sm text-(--ui-text-tertiary)">
          Reconnect the Bridge, choose the Brain and emperor, or move the Library of Alexandria.
        </p>
      </div>
      <Button className="w-fit" onClick={() => void runAgain()} type="button" variant="outline">
        Run SPQR setup again
      </Button>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </section>
  )
}
