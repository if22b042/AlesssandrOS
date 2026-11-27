import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '../fabio/hooks'
import { isMarkdown, isText } from './route'

export type SaveState = 'saved' | 'dirty' | 'saving' | 'failed'

export interface NoteState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  text: string
  error: string | null
  save: SaveState
  /** Text files other than Markdown open read-only. */
  readOnly: boolean
}

const IDLE: NoteState = { status: 'idle', text: '', error: null, save: 'saved', readOnly: false }
const SAVE_DELAY_MS = 700

interface Live {
  root: string
  path: string
  text: string
  saved: string
  timer: number
}

export interface UseNote {
  note: NoteState
  setText: (text: string) => void
  /** Writes pending edits now; resolves when done (also when there was nothing to write). */
  flush: () => Promise<void>
}

/** Loads one file and autosaves edits (debounced); leaving the file writes what is pending first. */
export function useNote(root: string | null, path: string): UseNote {
  const [note, setNote] = useState<NoteState>(IDLE)
  const live = useRef<Live | null>(null)

  const flushLive = useCallback(async (l: Live | null, report: boolean): Promise<void> => {
    if (!l) return
    window.clearTimeout(l.timer)
    l.timer = 0
    if (l.text === l.saved) return
    const sending = l.text
    if (report) setNote((n) => ({ ...n, save: 'saving' }))
    try {
      await window.aos.invoke('filippo:write', { root: l.root, path: l.path, text: sending })
      l.saved = sending
      if (report) setNote((n) => ({ ...n, save: l.text === l.saved ? 'saved' : 'dirty', error: null }))
    } catch (e) {
      if (report) setNote((n) => ({ ...n, save: 'failed', error: errorMessage(e) }))
    }
  }, [])

  useEffect(() => {
    if (root === null || path === '' || !isText(path)) {
      live.current = null
      setNote(IDLE)
      return
    }
    let active = true
    const l: Live = { root, path, text: '', saved: '', timer: 0 }
    live.current = l
    setNote({ ...IDLE, status: 'loading', readOnly: !isMarkdown(path) })
    window.aos.invoke('filippo:read', { root, path }).then(
      (r) => {
        if (!active) return
        l.text = r.text
        l.saved = r.text
        setNote({ status: 'ready', text: r.text, error: null, save: 'saved', readOnly: !isMarkdown(path) })
      },
      (e: unknown) => {
        if (active) setNote({ ...IDLE, status: 'error', error: errorMessage(e) })
      },
    )
    return () => {
      active = false
      void flushLive(l, false)
    }
  }, [root, path, flushLive])

  const setText = useCallback(
    (text: string) => {
      const l = live.current
      if (!l) return
      l.text = text
      window.clearTimeout(l.timer)
      l.timer = window.setTimeout(() => void flushLive(l, true), SAVE_DELAY_MS)
      setNote((n) => ({ ...n, text, save: 'dirty' }))
    },
    [flushLive],
  )

  const flush = useCallback(() => flushLive(live.current, true), [flushLive])

  return { note, setText, flush }
}

export function saveText(save: SaveState, error: string | null): string {
  if (save === 'saved') return 'Saved'
  if (save === 'saving') return 'Saving'
  if (save === 'failed') return `Not saved. ${error ?? ''}`.trim()
  return 'Unsaved changes'
}
