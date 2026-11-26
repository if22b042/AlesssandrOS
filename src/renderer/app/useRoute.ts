import { useSyncExternalStore } from 'react'
import { parseHash } from '../lib/routes'

function subscribe(callback: () => void): () => void {
  window.addEventListener('hashchange', callback)
  return () => window.removeEventListener('hashchange', callback)
}

/** Current route id from `location.hash`. */
export function useRoute(): string {
  return parseHash(useSyncExternalStore(subscribe, () => window.location.hash))
}

export function navigate(id: string): void {
  window.location.hash = id
}
