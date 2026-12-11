import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { PdfNote, UniFile } from '../../main/umberto/types'
import { Button, ErrorState, Segmented, Skeleton } from '../ui'
import { ClaudeColumn } from './ClaudeColumn'
import { errorMessage, type Load } from './hooks'
import { courseOf } from './claudeModel'
import { useStudyTicker } from './studyTime'
import { clampPage, matchPages, stepZoom, windowTitle } from './model'
import { NotesColumn } from './NotesColumn'
import { pdfjs, type PDFDocumentProxy } from './pdf'

type Outline = Awaited<ReturnType<PDFDocumentProxy['getOutline']>>

export interface ReaderProps {
  file: UniFile
  /** Opens at this page instead of the remembered one. */
  startPage?: number
  onClose: () => void
}

export function Reader({ file, startPage, onClose }: ReaderProps) {
  useStudyTicker(courseOf(file.path), 'reader')
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [page, setPage] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [zoom, setZoom] = useState(1.25)
  const [outline, setOutline] = useState<Outline>([])
  const [showOutline, setShowOutline] = useState(false)
  const [selection, setSelection] = useState('')
  const [notes, setNotes] = useState<Load<PdfNote[]>>({ state: 'loading' })
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<{ page: number; count: number }[] | null>(null)
  const [hitIndex, setHitIndex] = useState(0)
  const [searching, setSearching] = useState(false)
  const [pageError, setPageError] = useState<string | null>(null)
  const [side, setSide] = useState<'claude' | 'notes'>('claude')

  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const textLayer = useRef<HTMLDivElement>(null)
  const searchBox = useRef<HTMLInputElement>(null)
  const texts = useRef<string[] | null>(null)
  const positionReady = useRef(false)
  const activeQuery = useRef('')
  const firstPage = useRef(startPage)
  // Opening at a given page must not replace the remembered position until the user moves.
  const moved = useRef(startPage === undefined)

  const count = doc?.numPages ?? 0

  // Window title: Tito's study rule looks for ".pdf" in it (FR-UMB-12).
  useEffect(() => {
    document.title = windowTitle(file.name)
    return () => {
      document.title = windowTitle(null)
    }
  }, [file.name])

  // Load the document and the remembered position.
  useEffect(() => {
    let active = true
    let opened: PDFDocumentProxy | null = null
    positionReady.current = false
    texts.current = null
    ;(async () => {
      try {
        const [bytes, pos] = await Promise.all([
          window.aos.invoke('umberto:read-file', { path: file.path }),
          window.aos.invoke('umberto:position', { path: file.path }),
        ])
        const loaded = await pdfjs.getDocument({ data: bytes }).promise
        if (!active) {
          void loaded.destroy()
          return
        }
        opened = loaded
        const start = clampPage(firstPage.current ?? pos.page, loaded.numPages)
        setPage(start)
        setPageInput(String(start))
        if (pos.zoom !== undefined) setZoom(pos.zoom)
        setDoc(loaded)
        positionReady.current = true
        loaded.getOutline().then(
          (o) => active && setOutline(o),
          () => undefined,
        )
      } catch (e) {
        if (active) setLoadError(errorMessage(e) || 'This file could not be opened.')
      }
    })()
    return () => {
      active = false
      void opened?.destroy()
    }
  }, [file.path, attempt])

  // Notes of this PDF.
  const [notesTick, setNotesTick] = useState(0)
  const loadNotes = useCallback(() => {
    setNotes({ state: 'loading' })
    setNotesTick((n) => n + 1)
  }, [])
  useEffect(() => {
    let active = true
    window.aos.invoke('umberto:notes', { path: file.path }).then(
      (data) => active && setNotes({ state: 'ready', data }),
      (e: unknown) => active && setNotes({ state: 'error', error: errorMessage(e) }),
    )
    return () => {
      active = false
    }
  }, [file.path, notesTick])

  // Remember the last page and zoom.
  useEffect(() => {
    if (!positionReady.current || doc === null || !moved.current) return
    const t = window.setTimeout(() => void window.aos.invoke('umberto:position', { path: file.path, page, zoom }).catch(() => undefined), 400)
    return () => window.clearTimeout(t)
  }, [doc, page, zoom, file.path])

  // A page that stays shown for 3 s counts as seen (evidence for the subject page).
  useEffect(() => {
    if (!positionReady.current || doc === null) return
    const t = window.setTimeout(() => void window.aos.invoke('umberto:page-seen', { path: file.path, page }).catch(() => undefined), 3000)
    return () => window.clearTimeout(t)
  }, [doc, page, file.path])

  // Draw the page and its text layer.
  useEffect(() => {
    if (doc === null) return
    let cancelled = false
    let renderTask: { cancel: () => void; promise: Promise<unknown> } | null = null
    let layer: { cancel: () => void; render: () => Promise<unknown>; textDivs: HTMLElement[] } | null = null
;(async () => {
      try {
        const p = await doc.getPage(page)
        if (cancelled) return
        const viewport = p.getViewport({ scale: zoom })
        const ratio = window.devicePixelRatio || 1
        const el = canvas.current
        const text = textLayer.current
        if (!el || !text) return
        el.width = Math.floor(viewport.width * ratio)
        el.height = Math.floor(viewport.height * ratio)
        el.style.width = `${Math.floor(viewport.width)}px`
        el.style.height = `${Math.floor(viewport.height)}px`
        const context = el.getContext('2d')
        if (!context) throw new Error('No canvas')
        renderTask = p.render({ canvasContext: context, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] })
        const textOf = new pdfjs.TextLayer({ textContentSource: p.streamTextContent(), container: text, viewport })
        layer = textOf
        text.replaceChildren()
        text.style.width = el.style.width
        text.style.height = el.style.height
        text.style.setProperty('--scale-factor', String(zoom))
        await Promise.all([renderTask.promise, textOf.render()])
        if (cancelled) return
        markHits(textOf.textDivs, activeQuery.current)
        setPageError(null)
      } catch (e) {
        if (cancelled || (e instanceof Error && e.name === 'RenderingCancelledException')) return
        setPageError(errorMessage(e))
      }
    })()
    return () => {
      cancelled = true
      renderTask?.cancel()
      layer?.cancel()
    }
  }, [doc, page, zoom])

  const goTo = useCallback(
    (n: number) => {
      const next = clampPage(n, count)
      moved.current = true
      setPage(next)
      setPageInput(String(next))
      setSelection('')
      scroller.current?.scrollTo({ top: 0 })
    },
    [count],
  )

  // Selection inside the page becomes the anchor of a new note.
  function readSelection(): void {
    const sel = window.getSelection()
    const text = sel && !sel.isCollapsed && textLayer.current?.contains(sel.anchorNode) ? sel.toString().trim() : ''
    setSelection(text)
  }

  async function runSearch(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (doc === null) return
    const q = query.trim()
    activeQuery.current = q
    if (q === '') {
      setHits(null)
      if (textLayer.current) markHits(Array.from(textLayer.current.querySelectorAll<HTMLElement>('span')), '')
      return
    }
    setSearching(true)
    try {
      if (texts.current === null) {
        const all: string[] = []
        for (let i = 1; i <= doc.numPages; i++) {
          const content = await (await doc.getPage(i)).getTextContent()
          all.push(content.items.map((it) => ('str' in it ? it.str : '')).join(' '))
        }
        texts.current = all
      }
      const found = matchPages(texts.current, q)
      setHits(found)
      const first = Math.max(0, found.findIndex((h) => h.page >= page))
      setHitIndex(first)
      const target = found[first]
      if (target) goTo(target.page)
    } catch {
      setHits([])
    } finally {
      setSearching(false)
    }
  }

  function stepHit(direction: 1 | -1): void {
    if (hits === null || hits.length === 0) return
    const next = (hitIndex + direction + hits.length) % hits.length
    setHitIndex(next)
    const target = hits[next]
    if (target) goTo(target.page)
  }

  // Page highlights follow the query once a page is drawn; re-mark when the query is cleared.
  useEffect(() => {
    if (query.trim() === '') activeQuery.current = ''
  }, [query])

  function onKey(e: ReactKeyboardEvent): void {
    const target = e.target as HTMLElement
    if (target.closest('input, textarea')) return
    if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault()
      goTo(page + 1)
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault()
      goTo(page - 1)
    } else if (e.key === '+' || e.key === '=') setZoom((z) => stepZoom(z, 1))
    else if (e.key === '-') setZoom((z) => stepZoom(z, -1))
  }

  useEffect(() => {
    function find(e: KeyboardEvent): void {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        searchBox.current?.focus()
        searchBox.current?.select()
      }
    }
    window.addEventListener('keydown', find)
    return () => window.removeEventListener('keydown', find)
  }, [])

  function fitWidth(): void {
    const width = scroller.current?.clientWidth
    if (!doc || !width) return
    void doc.getPage(page).then((p) => {
      const base = p.getViewport({ scale: 1 }).width
      setZoom(Math.min(4, Math.max(0.25, Math.round(((width - 32) / base) * 100) / 100)))
    })
  }

  async function jumpToOutline(dest: string | unknown[] | null): Promise<void> {
    if (!doc || dest === null) return
    try {
      const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest
      const ref = explicit?.[0]
      if (ref === undefined || ref === null) return
      const index = typeof ref === 'object' ? await doc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]) : Number(ref)
      goTo(index + 1)
    } catch {
      /* a broken outline entry does nothing */
    }
  }

  const saveNote = useCallback(
    async (note: { id?: string; page: number; quote?: string; body: string }): Promise<void> => {
      const data = await window.aos.invoke('umberto:note-save', { path: file.path, note })
      setNotes({ state: 'ready', data })
    },
    [file.path],
  )
  const deleteNote = useCallback(
    async (id: string): Promise<void> => {
      const data = await window.aos.invoke('umberto:note-delete', { path: file.path, id })
      setNotes({ state: 'ready', data })
    },
    [file.path],
  )

  const outlineItems = useMemo(() => outline ?? [], [outline])
  const hitText =
    hits === null ? '' : hits.length === 0 ? 'No matches' : `Page ${hits[hitIndex]?.page ?? ''}, ${hitIndex + 1} of ${hits.length} pages with matches`

  return (
    <section className="umb-reader" aria-label={`Reading ${file.name}`} onKeyDown={onKey}>
      <header className="umb-reader-head">
        <Button variant="quiet" onClick={onClose}>
          Back to courses
        </Button>
        <h1 className="umb-reader-title">{file.name}</h1>
      </header>

      {loadError !== null ? (
        <ErrorState title="This PDF could not be opened." detail={loadError} onRetry={() => {
            setLoadError(null)
            setAttempt((n) => n + 1)
          }} />
      ) : doc === null ? (
        <div className="umb-skeleton" aria-busy="true" aria-label="Loading PDF">
          <Skeleton width="100%" height="2.75rem" />
          <Skeleton width="min(100%, 40rem)" height="30rem" />
        </div>
      ) : count === 0 ? (
        <p className="umb-note">This PDF has no pages.</p>
      ) : (
        <>
          <div className="umb-toolbar" role="toolbar" aria-label="PDF controls">
            <Button variant="secondary" onClick={() => goTo(page - 1)} disabled={page <= 1} aria-label="Previous page">
              Previous
            </Button>
            <form
              className="umb-pager"
              onSubmit={(e) => {
                e.preventDefault()
                goTo(Number(pageInput))
              }}
            >
              <label className="visually-hidden" htmlFor="umb-page">
                Page number
              </label>
              <input id="umb-page" className="field-input umb-page-input" inputMode="numeric" value={pageInput} onChange={(e) => setPageInput(e.target.value)} onBlur={() => setPageInput(String(page))} />
              <span className="umb-note">of {count}</span>
            </form>
            <Button variant="secondary" onClick={() => goTo(page + 1)} disabled={page >= count} aria-label="Next page">
              Next
            </Button>
            <span className="umb-sep" />
            <Button variant="secondary" onClick={() => setZoom((z) => stepZoom(z, -1))} aria-label="Zoom out">
              Zoom out
            </Button>
            <span className="umb-zoom">{Math.round(zoom * 100)}%</span>
            <Button variant="secondary" onClick={() => setZoom((z) => stepZoom(z, 1))} aria-label="Zoom in">
              Zoom in
            </Button>
            <Button variant="quiet" onClick={fitWidth}>
              Fit width
            </Button>
            <Button variant="quiet" onClick={() => setShowOutline((v) => !v)} aria-pressed={showOutline} disabled={outlineItems.length === 0}>
              {outlineItems.length === 0 ? 'No contents' : 'Contents'}
            </Button>
            <form className="umb-search" onSubmit={(e) => void runSearch(e)} role="search">
              <label className="visually-hidden" htmlFor="umb-search">
                Search in PDF
              </label>
              <input id="umb-search" ref={searchBox} className="field-input" type="search" placeholder="Search text" value={query} onChange={(e) => setQuery(e.target.value)} />
              <Button type="submit" variant="secondary" busy={searching}>
                Search
              </Button>
              <Button variant="quiet" onClick={() => stepHit(-1)} disabled={!hits || hits.length < 2} aria-label="Previous match">
                Earlier
              </Button>
              <Button variant="quiet" onClick={() => stepHit(1)} disabled={!hits || hits.length < 2} aria-label="Next match">
                Later
              </Button>
            </form>
          </div>
          {hitText !== '' ? (
            <p className="umb-note" role="status">
              {hitText}
            </p>
          ) : null}

          <div className="umb-workspace" data-outline={showOutline && outlineItems.length > 0 ? '' : undefined}>
            {showOutline && outlineItems.length > 0 ? (
              <nav className="umb-outline" aria-label="Contents">
                <OutlineList items={outlineItems} onJump={(d) => void jumpToOutline(d)} />
              </nav>
            ) : null}
            <div className="umb-pagearea" ref={scroller} tabIndex={0} aria-label={`Page ${page} of ${count}`}>
              {pageError !== null ? <ErrorState title="This page could not be drawn." detail={pageError} onRetry={() => setZoom((z) => z + 0.0001)} /> : null}
              <div className="umb-page" onMouseUp={readSelection} onKeyUp={readSelection}>
                <canvas ref={canvas} className="umb-canvas" />
                <div ref={textLayer} className="umb-text" />
              </div>
            </div>
            <div className="umb-side">
              <div className="umb-side-switch">
                <Segmented
                  label="Side column"
                  options={[
                    { value: 'claude', label: 'Claude' },
                    { value: 'notes', label: 'Notes' },
                  ]}
                  value={side}
                  onChange={setSide}
                />
              </div>
              {/* Stays mounted while Notes shows, so a draft question and a pending answer survive the switch. */}
              <div hidden={side !== 'claude'}>
                <ClaudeColumn key={file.path} file={file} page={page} selection={selection === '' ? null : selection} onJump={goTo} />
              </div>
              {side !== 'claude' ? (
                <NotesColumn notes={notes} page={page} selection={selection} onSave={saveNote} onDelete={deleteNote} onJump={goTo} onRetry={loadNotes} />
              ) : null}
            </div>
          </div>
        </>
      )}
    </section>
  )
}

function markHits(divs: HTMLElement[], query: string): void {
  const q = query.toLowerCase()
  for (const d of divs) {
    if (q !== '' && (d.textContent ?? '').toLowerCase().includes(q)) d.setAttribute('data-hit', '')
    else d.removeAttribute('data-hit')
  }
}

function OutlineList({ items, onJump }: { items: NonNullable<Outline>; onJump: (dest: string | unknown[] | null) => void }) {
  return (
    <ul className="umb-outline-list">
      {items.map((item, i) => (
        <li key={`${i}-${item.title}`}>
          <button type="button" className="umb-outline-item" onClick={() => onJump(item.dest as string | unknown[] | null)}>
            {item.title}
          </button>
          {item.items.length > 0 ? <OutlineList items={item.items} onJump={onJump} /> : null}
        </li>
      ))}
    </ul>
  )
}
