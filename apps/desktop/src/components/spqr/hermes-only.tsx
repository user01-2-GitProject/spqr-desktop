import { useStore } from '@nanostores/react'
import type { ReactNode } from 'react'

import { $hermesConnected } from '@/store/spqr-engine'

/** Shows `children` only while Hermes is connected; otherwise `fallback` (SPQR's
 *  own version of the feature) or, with none, an inactive notice. */
export function HermesOnly({ children, fallback, what }: { children: ReactNode; fallback?: ReactNode; what: string }) {
  const connected = useStore($hermesConnected)

  if (connected) {
    return <>{children}</>
  }

  if (fallback) {
    return <>{fallback}</>
  }

  return (
    <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
      <div className="font-medium text-foreground">{what} needs Hermes</div>
      <div className="max-w-xs">
        This part of SPQR works when Hermes is connected as one of your agents. It stays here, inactive, until then.
      </div>
    </div>
  )
}
