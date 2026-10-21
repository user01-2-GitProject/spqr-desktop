import { useCallback, useEffect, useState } from 'react'

import { useApp } from '@/state/store'

/** Load-on-mount (and on profile switch) with manual reload. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const profile = useApp(s => s.profile)
  const [data, setData] = useState<T | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [loading, setLoading] = useState(true)

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(() => {
    setLoading(true)
    setError(undefined)

    return fn()
      .then(setData)
      .catch(e => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false))
  }, [profile, ...deps])

  useEffect(() => {
    void reload()
  }, [reload])

  return { data, error, loading, reload }
}

export function Loadable({ error, loading }: { error?: string; loading: boolean }) {
  if (error) {
    return (
      <p data-part="error" role="alert">
        {error}
      </p>
    )
  }

  return loading ? <p data-part="loading">Loading…</p> : null
}
