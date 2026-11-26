import { useCallback, useEffect, useState } from 'react'
import type { ListFilter } from '../../main/data/DataStore'
import type { EntityByType, EntityFile, EntityType } from '../../shared/types'

export type LoadState = 'loading' | 'empty' | 'error' | 'full'

export interface Entities<T extends EntityType> {
  state: LoadState
  items: EntityFile<EntityByType[T]>[]
  error: string | null
  reload: () => void
}

/** Lists entities of one type and refetches whenever main reports a change to that type. */
export function useEntities<T extends EntityType>(type: T, filter?: ListFilter): Entities<T> {
  const [items, setItems] = useState<EntityFile<EntityByType[T]>[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [tick, setTick] = useState(0)
  const filterKey = JSON.stringify(filter ?? null)

  const reload = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    let active = true
    const parsed = JSON.parse(filterKey) as ListFilter | null
    window.aos
      .invoke('data:list', parsed ? { type, filter: parsed } : { type })
      .then((result) => {
        if (!active) return
        setItems(result as unknown as EntityFile<EntityByType[T]>[])
        setError(null)
        setLoaded(true)
      })
      .catch((e: unknown) => {
        if (!active) return
        setError(e instanceof Error ? e.message : String(e))
        setLoaded(true)
      })
    return () => {
      active = false
    }
  }, [type, filterKey, tick])

  useEffect(
    () =>
      window.aos.on('data:changed', (change) => {
        if (change.type === type) reload()
      }),
    [type, reload],
  )

  const state: LoadState = !loaded ? 'loading' : error !== null ? 'error' : items.length === 0 ? 'empty' : 'full'
  return { state, items, error, reload }
}
