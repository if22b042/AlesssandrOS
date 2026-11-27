import { useCallback, useEffect, useState } from 'react'

export interface Async<T> {
  state: 'loading' | 'error' | 'full'
  data: T | null
  error: string | null
  reload: () => void
}

/** Runs `load` whenever it changes (wrap it in useCallback) or `reload()` is called; keeps the old data while reloading. */
export function useAsync<T>(load: () => Promise<T>): Async<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    let active = true
    load()
      .then((value) => {
        if (!active) return
        setData(value)
        setError(null)
        setLoaded(true)
      })
      .catch((e: unknown) => {
        if (!active) return
        setError(messageOf(e))
        setLoaded(true)
      })
    return () => {
      active = false
    }
  }, [load, tick])

  return { state: !loaded ? 'loading' : error !== null ? 'error' : 'full', data, error, reload }
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
