import { useCallback, useEffect, useState } from 'react'

export type Load<T> = { state: 'loading' } | { state: 'error'; error: string } | { state: 'ready'; data: T }

export const errorMessage = (e: unknown): string =>
  e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e)

/** Runs a request on mount and whenever `key` changes or `reload()` is called; stale answers are dropped. */
export function useRequest<T>(run: () => Promise<T>, key: string): { load: Load<T>; reload: () => void } {
  const [load, setLoad] = useState<Load<T>>({ state: 'loading' })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let active = true
    run().then(
      (data) => active && setLoad({ state: 'ready', data }),
      (e: unknown) => active && setLoad({ state: 'error', error: errorMessage(e) }),
    )
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the request's inputs
  }, [key, tick])
  const reload = useCallback(() => setTick((n) => n + 1), [])
  return { load, reload }
}
