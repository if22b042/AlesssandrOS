import type { ScreenSnapshot } from '../ui/contextMenuModel'

/** Tiny store for the "Ask Claudio about this" dialog: the snapshot taken when the menu item was chosen. */
type Listener = () => void

let current: ScreenSnapshot | null = null
const listeners = new Set<Listener>()

function emit(): void {
  for (const l of listeners) l()
}

export function openAskClaudio(snapshot: ScreenSnapshot): void {
  current = snapshot
  emit()
}

export function closeAskClaudio(): void {
  if (current === null) return
  current = null
  emit()
}

export function currentAsk(): ScreenSnapshot | null {
  return current
}

export function subscribeAsk(l: Listener): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}
