import { useCallback, useEffect, useRef, useState } from 'react'
import type { FilippoEntry, FilippoHit, FilippoLinks, FilippoRoot } from '../../shared/filippo'
import { errorMessage, go, useHash, useRequest } from '../fabio/hooks'
import { Button, ErrorState, Field, Segmented, Skeleton } from '../ui'
import { Editor } from './Editor'
import { Graph } from './Graph'
import { Preview } from './Preview'
import { DEFAULT_ROOT, formatFilippoHash, isMarkdown, isText, parentPath, parseFilippoRoute } from './route'
import { Tree } from './Tree'
import { saveText, useNote } from './useNote'
import './filippo.css'

type Mode = 'write' | 'split' | 'preview'
type Area = 'note' | 'graph'

const MODES = [
  { value: 'write', label: 'Write' },
  { value: 'split', label: 'Both' },
  { value: 'preview', label: 'Preview' },
] as const
const AREAS = [
  { value: 'note', label: 'Note' },
  { value: 'graph', label: 'Graph' },
] as const

const EMPTY_LINKS: FilippoLinks = { notes: [], edges: [], backlinks: {}, truncated: false }

/** `#filippo/<root>/<path>`: tree, Markdown editor with preview, backlinks, graph and search. */
export function Filippo() {
  const route = parseFilippoRoute(useHash())
  const roots = useRequest<FilippoRoot[]>(() => window.aos.invoke('filippo:roots'), 'roots')
  const list = roots.load.state === 'ready' ? roots.load.data : null
  const rootId = route.root ?? DEFAULT_ROOT
  const root = list?.find((r) => r.id === rootId) ?? null

  if (roots.load.state === 'error') {
    return (
      <section className="screen-body fil">
        <ErrorState title="The folders did not load." detail={roots.load.error} onRetry={roots.reload} />
      </section>
    )
  }
  if (list === null) {
    return (
      <section className="screen-body fil" aria-busy="true">
        <Skeleton width="30%" height="3rem" />
        <Skeleton height="20rem" />
      </section>
    )
  }
  if (root === null) {
    return (
      <section className="screen-body fil">
        <header className="screen-head">
          <h1>Filippo</h1>
        </header>
        <p className="lead">This project is not in Fabio any more.</p>
        <div>
          <Button variant="secondary" onClick={() => go(formatFilippoHash(DEFAULT_ROOT))}>
            Open the data folder
          </Button>
        </div>
      </section>
    )
  }
  return <Workspace key={root.id} root={root} roots={list} path={route.path} />
}

interface WorkspaceProps {
  root: FilippoRoot
  roots: FilippoRoot[]
  path: string
}

function Workspace({ root, roots, path }: WorkspaceProps) {
  const [mode, setMode] = useState<Mode>('write')
  const [area, setArea] = useState<Area>('note')
  const [nonce, setNonce] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const links = useRequest<FilippoLinks>(() => window.aos.invoke('filippo:links', { root: root.id }), root.id)
  const index = links.load.state === 'ready' ? links.load.data : EMPTY_LINKS
  const { note, setText, flush } = useNote(root.id, path)

  const reloadLinks = links.reload
  const prevSave = useRef(note.save)
  useEffect(() => {
    const wasPending = prevSave.current !== 'saved'
    prevSave.current = note.save
    if (!wasPending || note.save !== 'saved') return
    const timer = window.setTimeout(reloadLinks, 2500)
    return () => window.clearTimeout(timer)
  }, [note.save, reloadLinks])

  const open = useCallback((to: string) => {
    setArea('note')
    setNotice(null)
    go(formatFilippoHash(root.id, to))
  }, [root.id])

  async function openEntry(entry: FilippoEntry): Promise<void> {
    if (isText(entry.path)) {
      open(entry.path)
      return
    }
    try {
      await window.aos.invoke('filippo:open-external', { root: root.id, path: entry.path })
      setNotice(`Opened ${entry.name} with the system app.`)
    } catch (e) {
      setNotice(errorMessage(e))
    }
  }

  async function createNote(name: string): Promise<void> {
    const folder = parentPath(path)
    const to = `${folder === '' ? '' : `${folder}/`}${name}.md`
    try {
      await flush()
      const entry = await window.aos.invoke('filippo:create', { root: root.id, path: to, text: `# ${name}\n` })
      setNonce((n) => n + 1)
      links.reload()
      open(entry.path)
    } catch (e) {
      setNotice(errorMessage(e))
    }
  }

  const backlinks = index.backlinks[path] ?? []
  const outgoing = index.edges.filter((e) => e.from === path)
  const nameOf = (p: string): string => index.notes.find((n) => n.path === p)?.name ?? p
  const editable = isMarkdown(path)
  const showEditor = mode !== 'preview'
  const showPreview = mode !== 'write'

  return (
    <section className="screen-body fil">
      <header className="screen-head fil-head">
        <div>
          <h1>Filippo</h1>
          <p className="screen-sub">{root.kind === 'data' ? 'The data folder' : root.name}</p>
        </div>
        <div className="fil-head-tools">
          <div className="field fil-root">
            <label className="field-label" htmlFor="fil-root">
              Folder
            </label>
            <select id="fil-root" className="field-input" value={root.id} onChange={(e) => go(formatFilippoHash(e.target.value))}>
              {roots.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.kind === 'data' ? 'Data folder' : r.name}
                </option>
              ))}
            </select>
          </div>
          {root.kind === 'project' ? (
            <Button variant="quiet" onClick={() => go(`fabio/${encodeURIComponent(root.id)}`)}>
              Project dashboard
            </Button>
          ) : null}
        </div>
      </header>

      <div className="fil-layout">
        <nav className="fil-left" aria-label="Files">
          <Field label="Search names and text" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query.trim() !== '' ? (
            <SearchResults root={root.id} query={query.trim()} onOpen={(p) => open(p)} />
          ) : (
            <Tree
              root={root.id}
              canDelete={root.kind === 'data'}
              openPath={path}
              nonce={nonce}
              beforeChange={flush}
              onOpen={(entry) => void openEntry(entry)}
              onRenamed={(from, entry) => {
                if (path === from) open(entry.path)
                else if (path.startsWith(`${from}/`)) open(`${entry.path}${path.slice(from.length)}`)
              }}
              onDeleted={(p) => {
                if (path === p || path.startsWith(`${p}/`)) go(formatFilippoHash(root.id))
              }}
              onChanged={links.reload}
            />
          )}
          {notice !== null ? (
            <p className="fil-note" role="status">
              {notice}
            </p>
          ) : null}
        </nav>

        <div className="fil-center">
          <div className="fil-center-head">
            <Segmented label="View" options={AREAS} value={area} onChange={setArea} />
            {area === 'note' && path !== '' && editable ? <Segmented label="Mode" options={MODES} value={mode} onChange={setMode} /> : null}
            {area === 'note' && path !== '' && note.status === 'ready' && !note.readOnly ? (
              <p className="fil-save" role="status" data-failed={note.save === 'failed' || undefined}>
                {saveText(note.save, note.error)}
              </p>
            ) : null}
          </div>

          {area === 'graph' ? (
            links.load.state === 'loading' ? (
              <Skeleton height="20rem" />
            ) : links.load.state === 'error' ? (
              <ErrorState title="The links did not load." detail={links.load.error} onRetry={links.reload} />
            ) : (
              <Graph links={index} current={path} onOpen={open} />
            )
          ) : path === '' ? (
            <p className="fil-note fil-hint">Pick a note on the left, or start one with New note. Link notes with [[double brackets]].</p>
          ) : !isText(path) ? (
            <p className="fil-note fil-hint">This kind of file opens with the system app. Pick it again in the tree.</p>
          ) : note.status === 'loading' || note.status === 'idle' ? (
            <Skeleton height="20rem" />
          ) : note.status === 'error' ? (
            <ErrorState title="The file did not open." detail={note.error} onRetry={() => go(formatFilippoHash(root.id, path))} />
          ) : (
            <div className="fil-pane" data-mode={editable ? mode : 'write'}>
              <h2 className="fil-path">{path}</h2>
              {showEditor || !editable ? <Editor label={`Text of ${path}`} text={note.text} readOnly={note.readOnly} notes={index.notes} onChange={setText} onSaveNow={() => void flush()} {...(root.kind === 'data' ? { historyPath: path } : {})} /> : null}
              {editable && showPreview ? <Preview text={note.text} notes={index.notes} path={path} onOpen={open} onCreate={(n) => void createNote(n)} /> : null}
            </div>
          )}
        </div>

        <aside className="fil-right" aria-label="Links">
          <h2>Linked from here</h2>
          {path === '' || !editable ? (
            <p className="fil-note">Open a note to see its links.</p>
          ) : (
            <>
              {outgoing.length === 0 ? (
                <p className="fil-note">This note links to nothing yet.</p>
              ) : (
                <ul className="fil-links">
                  {outgoing.map((e) => (
                    <li key={e.to}>
                      <button type="button" className="fil-link" onClick={() => open(e.to)}>
                        {nameOf(e.to)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <h2>Backlinks</h2>
              {links.load.state === 'loading' ? (
                <Skeleton height="3rem" />
              ) : backlinks.length === 0 ? (
                <p className="fil-note">No other note links here.</p>
              ) : (
                <ul className="fil-links">
                  {backlinks.map((b) => (
                    <li key={b.from}>
                      <button type="button" className="fil-link" onClick={() => open(b.from)}>
                        {nameOf(b.from)}
                      </button>
                      <p className="fil-note fil-excerpt">{b.excerpt}</p>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </aside>
      </div>
    </section>
  )
}

function SearchResults({ root, query, onOpen }: { root: string; query: string; onOpen: (path: string) => void }) {
  const [result, setResult] = useState<{ query: string; hits: FilippoHit[] | null; error: string | null } | null>(null)
  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      window.aos.invoke('filippo:search', { root, query }).then(
        (hits) => active && setResult({ query, hits, error: null }),
        (e: unknown) => active && setResult({ query, hits: null, error: errorMessage(e) }),
      )
    }, 250)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [root, query])

  if (result?.query !== query) return <Skeleton height="4rem" />
  if (result.error !== null) {
    return (
      <p className="field-error" role="alert">
        {result.error}
      </p>
    )
  }
  if (!result.hits || result.hits.length === 0) return <p className="fil-note">Nothing matches {query}.</p>
  return (
    <ul className="fil-hits" aria-label="Search results">
      {result.hits.map((h) => (
        <li key={h.path}>
          <button type="button" className="fil-hit" onClick={() => onOpen(h.path)}>
            <span className="fil-hit-name">{h.name}</span>
            <span className="fil-note">{h.kind === 'content' ? h.line : h.path}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
