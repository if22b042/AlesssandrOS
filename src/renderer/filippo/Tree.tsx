import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import type { FilippoEntry } from '../../shared/filippo'
import { errorMessage } from '../fabio/hooks'
import { Button, Skeleton } from '../ui'
import { ancestorsOf, isText, parentPath, targetPath } from './route'

type FormKind = 'note' | 'folder' | 'rename'

export interface TreeProps {
  root: string
  /** The data folder moves deleted files to `_trash/`; project folders do not delete at all. */
  canDelete: boolean
  /** The open file: its folders open and it is marked. */
  openPath: string
  /** Bumped when something outside the tree changed files. */
  nonce: number
  /** Writes pending edits so a rename or delete never races an autosave. */
  beforeChange: () => Promise<void>
  onOpen: (entry: FilippoEntry) => void
  onRenamed: (from: string, entry: FilippoEntry) => void
  onDeleted: (path: string) => void
  onChanged: () => void
}

/** Lazy folder tree with new, rename and delete. Remount (key) to switch root. */
export function Tree({ root, canDelete, openPath, nonce, beforeChange, onOpen, onRenamed, onDeleted, onChanged }: TreeProps) {
  const [dirs, setDirs] = useState<Record<string, FilippoEntry[]>>({})
  const [failed, setFailed] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [current, setCurrent] = useState<FilippoEntry | null>(null)
  const [form, setForm] = useState<{ kind: FormKind; value: string; error: string | null; busy: boolean } | null>(null)
  const [confirm, setConfirm] = useState(false)
  const loaded = useRef<Set<string>>(new Set())

  const load = useCallback(
    (path: string): Promise<void> =>
      window.aos.invoke('filippo:tree', { root, path }).then(
        (entries) => {
          loaded.current.add(path)
          setDirs((d) => ({ ...d, [path]: entries }))
          setFailed(null)
        },
        (e: unknown) => setFailed(errorMessage(e)),
      ),
    [root],
  )
  const reloadAll = useCallback(() => Promise.all([...loaded.current].map(load)).then(() => undefined), [load])

  useEffect(() => {
    void load('')
  }, [load])

  // Files changed elsewhere (a save that created a file, a rename in the preview): refresh what is shown.
  const firstNonce = useRef(nonce)
  useEffect(() => {
    if (firstNonce.current === nonce) return
    void reloadAll()
  }, [nonce, reloadAll])

  // Opening a file from a link or the search shows it in the tree.
  useEffect(() => {
    const folders = ancestorsOf(openPath)
    if (folders.length === 0) return
    setExpanded((s) => new Set([...s, ...folders]))
    for (const f of folders) if (!loaded.current.has(f)) void load(f)
  }, [openPath, load])

  function toggle(entry: FilippoEntry): void {
    setCurrent(entry)
    setConfirm(false)
    if (!entry.dir) {
      onOpen(entry)
      return
    }
    const next = new Set(expanded)
    if (next.has(entry.path)) next.delete(entry.path)
    else {
      next.add(entry.path)
      if (!loaded.current.has(entry.path)) void load(entry.path)
    }
    setExpanded(next)
  }

  const folderForNew = current === null ? '' : current.dir ? current.path : parentPath(current.path)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!form) return
    const to = targetPath(form.value, form.kind === 'rename' ? parentPath(current?.path ?? '') : folderForNew, form.kind, current?.name ?? '')
    if (to === null) {
      setForm({ ...form, error: 'Type a name.' })
      return
    }
    setForm({ ...form, busy: true, error: null })
    try {
      await beforeChange()
      if (form.kind === 'rename' && current) {
        const entry = await window.aos.invoke('filippo:rename', { root, from: current.path, to })
        setCurrent(entry)
        onRenamed(current.path, entry)
      } else {
        const entry = await window.aos.invoke('filippo:create', { root, path: to, dir: form.kind === 'folder' })
        if (entry.dir) setCurrent(entry)
        setExpanded((s) => new Set([...s, ...ancestorsOf(entry.path)]))
        if (!entry.dir) onOpen(entry)
      }
      setForm(null)
      await reloadAll()
      onChanged()
    } catch (err) {
      setForm((f) => (f ? { ...f, busy: false, error: errorMessage(err) } : f))
    }
  }

  async function remove(): Promise<void> {
    if (!current) return
    setForm(null)
    try {
      await beforeChange()
      await window.aos.invoke('filippo:delete', { root, path: current.path })
      onDeleted(current.path)
      setCurrent(null)
      setConfirm(false)
      await reloadAll()
      onChanged()
    } catch (err) {
      setFailed(errorMessage(err))
      setConfirm(false)
    }
  }

  function row(entry: FilippoEntry, depth: number) {
    const open = expanded.has(entry.path)
    const children = dirs[entry.path]
    return (
      <li key={entry.path}>
        <button
          type="button"
          className="fil-row"
          style={{ '--depth': depth } as CSSProperties}
          aria-expanded={entry.dir ? open : undefined}
          aria-current={!entry.dir && entry.path === openPath ? 'true' : undefined}
          data-selected={current?.path === entry.path || undefined}
          data-plain={!entry.dir && !isText(entry.path) ? '' : undefined}
          onClick={() => toggle(entry)}
        >
          {entry.dir ? (
            <svg className="fil-chevron" data-open={open || undefined} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
              <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          ) : (
            <span className="fil-chevron" aria-hidden="true" />
          )}
          <span className="fil-row-name">{entry.name}</span>
        </button>
        {entry.dir && open ? (
          children === undefined ? (
            <div className="fil-row-loading">
              <Skeleton width="60%" />
            </div>
          ) : children.length === 0 ? (
            <p className="fil-empty-dir" style={{ '--depth': depth + 1 } as CSSProperties}>
              Empty
            </p>
          ) : (
            <ul className="fil-tree-list">{children.map((c) => row(c, depth + 1))}</ul>
          )
        ) : null}
      </li>
    )
  }

  const top = dirs['']
  return (
    <div className="fil-tree">
      <div className="fil-toolbar" role="toolbar" aria-label="Files">
        <Button variant="secondary" onClick={() => setForm({ kind: 'note', value: '', error: null, busy: false })}>
          New note
        </Button>
        <Button variant="quiet" onClick={() => setForm({ kind: 'folder', value: '', error: null, busy: false })}>
          New folder
        </Button>
        <Button variant="quiet" disabled={current === null} onClick={() => current && setForm({ kind: 'rename', value: current.name, error: null, busy: false })}>
          Rename
        </Button>
        {canDelete ? (
          <Button variant="quiet" disabled={current === null} onClick={() => setConfirm(true)}>
            Delete
          </Button>
        ) : null}
      </div>

      {form ? (
        <form className="fil-name-form" onSubmit={(e) => void submit(e)}>
          <label className="field-label" htmlFor="fil-name">
            {form.kind === 'rename' ? 'New name, or a path to move it' : form.kind === 'note' ? `New note in ${folderForNew || 'the top folder'}` : `New folder in ${folderForNew || 'the top folder'}`}
          </label>
          <input id="fil-name" className="field-input" value={form.value} autoFocus aria-invalid={form.error ? true : undefined} onChange={(e) => setForm({ ...form, value: e.target.value })} />
          {form.error ? (
            <p className="field-error" role="alert">
              {form.error}
            </p>
          ) : null}
          <div className="fil-row-actions">
            <Button type="submit" variant="primary" busy={form.busy}>
              {form.kind === 'rename' ? 'Rename' : 'Create'}
            </Button>
            <Button variant="quiet" onClick={() => setForm(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {confirm && current ? (
        <div className="fil-confirm" role="alertdialog" aria-label="Delete">
          <p>
            Move {current.name} to the trash folder? It stays recoverable there.
          </p>
          <div className="fil-row-actions">
            <Button variant="secondary" onClick={() => void remove()}>
              Move to trash
            </Button>
            <Button variant="quiet" onClick={() => setConfirm(false)}>
              Keep
            </Button>
          </div>
        </div>
      ) : null}

      {failed ? (
        <p className="field-error" role="alert">
          {failed}
        </p>
      ) : null}

      {top === undefined ? (
        <div className="fil-row-loading" aria-busy="true">
          <Skeleton height="1.5rem" />
          <Skeleton width="70%" height="1.5rem" />
          <Skeleton width="80%" height="1.5rem" />
        </div>
      ) : top.length === 0 ? (
        <p className="fil-note">This folder is empty. New note starts the first one.</p>
      ) : (
        <ul className="fil-tree-list">{top.map((e) => row(e, 0))}</ul>
      )}
    </div>
  )
}
