import { useEffect, useMemo, useState } from 'react'
import type { AnyEntity, EntityFile } from '../../shared/types'
import { navigate } from '../app/useRoute'
import { ErrorState, Field, Skeleton } from '../ui'
import { queryFromHash, SEARCH_TYPES, searchEntities } from './searchModel'
import './command.css'

/** `#search?q=...`: matches across blocks, milestones, goals, recurring tasks, thoughts and workouts. */
export function Search() {
  const [query, setQuery] = useState(() => queryFromHash(window.location.hash))
  const [files, setFiles] = useState<EntityFile<AnyEntity>[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  // A new search from the command bar arrives as a new hash.
  useEffect(() => {
    const onHash = (): void => setQuery(queryFromHash(window.location.hash))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    let active = true
    Promise.all(SEARCH_TYPES.map((type) => window.aos.invoke('data:list', { type })))
      .then((lists) => {
        if (!active) return
        setFiles(lists.flat())
        setError(null)
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      active = false
    }
  }, [tick])

  const hits = useMemo(() => (files ? searchEntities(files, query) : []), [files, query])

  return (
    <div className="screen-body search">
      <h1>Search</h1>
      <Field label="Search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Words in a title or note" autoFocus />
      {error !== null ? (
        <ErrorState title="Could not search" detail={error} onRetry={() => setTick((n) => n + 1)} />
      ) : files === null ? (
        <Skeleton />
      ) : query.trim() === '' ? (
        <p className="search-note">Type a word to look across your calendar, thoughts and workouts.</p>
      ) : hits.length === 0 ? (
        <p className="search-note">Nothing matches that.</p>
      ) : (
        <ul className="search-list" aria-label="Matches">
          {hits.map((h) => (
            <li key={`${h.type}-${h.id}`}>
              <a className="search-hit" href={`#${h.route}`} onClick={(e) => { e.preventDefault(); navigate(h.route) }}>
                <span className="search-hit-title">{h.title}</span>
                <span className="search-hit-meta">{h.type}{h.detail ? ` · ${h.detail.slice(0, 16).replace('T', ' ')}` : ''}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
