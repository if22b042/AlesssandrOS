import { useCallback, useEffect, useState } from 'react'
import type { PlanPreviewData, QuizStats, RacePrediction, VideoView } from '../../shared/plans'

export interface Loaded<T> {
  state: 'loading' | 'error' | 'full'
  data: T | null
  error: string | null
  reload: () => void
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))

/** Runs `load` on mount, when it changes (wrap it in useCallback), on `reload()` and when main reports a change to one of `types`. */
function useLoaded<T>(load: () => Promise<T>, types: readonly string[]): Loaded<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])
  const key = types.join(',')

  useEffect(() => {
    let active = true
    load().then(
      (value) => {
        if (!active) return
        setData(value)
        setError(null)
        setLoaded(true)
      },
      (e: unknown) => {
        if (!active) return
        setError(messageOf(e))
        setLoaded(true)
      },
    )
    return () => {
      active = false
    }
  }, [load, tick])

  useEffect(() => {
    const watched = key.split(',')
    return window.aos.on('data:changed', (change) => {
      if (watched.includes(change.type)) reload()
    })
  }, [key, reload])

  return { state: !loaded ? 'loading' : error !== null ? 'error' : 'full', data, error, reload }
}

/** Plans that are still previews (they show on the calendar as an overlay). */
export function usePlanPreviews(): Loaded<PlanPreviewData[]> {
  const load = useCallback(() => window.aos.invoke('plans:list', { status: 'preview' }), [])
  return useLoaded(load, ['plan'])
}

export function useVideos(goalId?: string): Loaded<VideoView[]> {
  const load = useCallback(() => window.aos.invoke('plans:videos', goalId === undefined ? undefined : { goalId }), [goalId])
  return useLoaded(load, ['video-pick'])
}

export function usePrediction(goalId: string | null, distanceKm?: number, targetSeconds?: number): Loaded<RacePrediction | null> {
  const load = useCallback(
    () =>
      goalId === null
        ? Promise.resolve(null)
        : window.aos.invoke('plans:prediction', { goalId, ...(distanceKm !== undefined ? { distanceKm } : {}), ...(targetSeconds !== undefined ? { targetSeconds } : {}) }),
    [goalId, distanceKm, targetSeconds],
  )
  return useLoaded(load, ['workout', 'goal'])
}

export function useQuizStats(): Loaded<QuizStats> {
  const load = useCallback(() => window.aos.invoke('plans:quiz-stats'), [])
  return useLoaded(load, ['quiz-card', 'milestone'])
}
