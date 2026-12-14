import { useRef, useState, type ChangeEvent } from 'react'
import type { CourseInfo, UniFile } from '../../main/umberto/types'
import { Button, ErrorState, Field, Skeleton } from '../ui'
import { useFiles } from './hooks'
import { badgeText, bytesToBase64, formatDate, formatSize, isCollectionName, MAX_UPLOAD_BYTES } from './model'

export function FileList({ course, refreshKey, onOpen, onChanged, compact = false }: { course: Pick<CourseInfo, 'id' | 'name'>; refreshKey: number; onOpen: (f: UniFile) => void; onChanged: () => void; compact?: boolean }) {
  const { load, reload } = useFiles(course.id, refreshKey)
  return (
    <section className="umb-files" data-compact={compact || undefined} aria-label={`Files of ${course.name}`}>
      <header className="umb-files-head">
        {compact ? <h2>Files</h2> : <h2>{course.name}</h2>}
        <span className="umb-row">
          <OpenFolder course={course.id} />
          <AddFiles
            target={course.id}
            compact={compact}
            onDone={() => {
              reload()
              onChanged()
            }}
          />
        </span>
      </header>
      {load.state === 'loading' ? (
        <div className="umb-skeleton" aria-busy="true" aria-label="Loading files">
          <Skeleton width="100%" height="3rem" />
          <Skeleton width="100%" height="3rem" />
        </div>
      ) : load.state === 'error' ? (
        <ErrorState title="Files did not load." detail={load.error} onRetry={reload} />
      ) : load.data.length === 0 ? (
        <p className="umb-note">Nothing in this folder yet. Use Add files to put your own PDFs here.</p>
      ) : (
        <table className="umb-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col" className="umb-num">
                Size
              </th>
              <th scope="col">Changed</th>
              <th scope="col">
                <span className="visually-hidden">Status</span>
              </th>
              <th scope="col">
                <span className="visually-hidden">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {load.data.map((f) => (
              <FileRow key={f.path} file={f} onOpen={onOpen} />
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** Opens the course folder in the system file manager. */
function OpenFolder({ course }: { course: string }) {
  const [error, setError] = useState(false)
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setError(false)
          window.aos.invoke('umberto:open-folder', { course }).catch(() => setError(true))
        }}
      >
        Open folder
      </Button>
      {error ? <span className="umb-row-error"> Could not open the folder</span> : null}
    </>
  )
}

function FileRow({ file, onOpen }: { file: UniFile; onOpen: (f: UniFile) => void }) {
  const [error, setError] = useState<string | null>(null)
  async function external(): Promise<void> {
    setError(null)
    try {
      await window.aos.invoke('umberto:open-external', { path: file.path })
    } catch {
      setError('Could not open the file')
    }
  }
  const status = [badgeText(file.badge), file.removed ? 'Removed on Moodle' : '', file.notes > 0 ? 'Has notes' : ''].filter(Boolean).join(', ')
  return (
    <tr>
      <th scope="row" className="umb-file-name">
        {file.name}
        {error !== null ? <span className="umb-row-error"> {error}</span> : null}
      </th>
      <td className="umb-num">{formatSize(file.size)}</td>
      <td>{formatDate(file.modified)}</td>
      <td className="umb-status">{status}</td>
      <td className="umb-actions">
        {file.kind === 'pdf' ? (
          <span className="umb-row umb-row-end">
            <Button variant="secondary" onClick={() => onOpen(file)} aria-label={`Read ${file.name}`}>
              Read
            </Button>
            <Button variant="quiet" onClick={() => void external()} aria-label={`Open ${file.name} externally`}>
              Open externally
            </Button>
          </span>
        ) : (
          <Button variant="quiet" onClick={() => void external()} aria-label={`Open ${file.name} externally`}>
            Open externally
          </Button>
        )}
      </td>
    </tr>
  )
}

/** "Add files": a picker for PDFs, images and text; `target` is a course id, or null to name a new collection. */
export function AddFiles({ target, onDone, compact = false }: { target: string | null; onDone: () => void; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [added, setAdded] = useState(0)
  const nameError = target === null && name.trim() !== '' && !isCollectionName(name.trim()) ? 'Use letters, numbers, spaces, dots and dashes' : null
  const course = target ?? `collections/${name.trim()}`
  const blocked = target === null && (name.trim() === '' || nameError !== null)

  async function pick(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    if (files.length === 0) return
    setBusy(true)
    setErrors([])
    setAdded(0)
    const failed: string[] = []
    let ok = 0
    for (const file of files) {
      if (file.size > MAX_UPLOAD_BYTES) {
        failed.push(`${file.name}: larger than 100 MB`)
        continue
      }
      try {
        const base64 = bytesToBase64(new Uint8Array(await file.arrayBuffer()))
        await window.aos.invoke('umberto:add-files', { course, name: file.name, base64 })
        ok++
      } catch (err) {
        const text = err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'failed'
        failed.push(`${file.name}: ${text}`)
      }
    }
    setErrors(failed)
    setAdded(ok)
    setBusy(false)
    if (ok > 0) {
      if (target === null) setName('')
      onDone()
    }
  }

  return (
    <div className="umb-add">
      {target === null ? (
        <Field label="New collection" value={name} error={nameError} onChange={(e) => setName(e.target.value)} hint="Files are saved in uni/collections." />
      ) : null}
      <input ref={input} className="visually-hidden" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.md,.zip" tabIndex={-1} onChange={(e) => void pick(e)} aria-hidden="true" />
      <Button variant={target === null || compact ? 'secondary' : 'primary'} busy={busy} disabled={blocked} onClick={() => input.current?.click()}>
        Add files
      </Button>
      {added > 0 ? (
        <p className="umb-note" role="status">
          Added {added} {added === 1 ? 'file' : 'files'}.
        </p>
      ) : null}
      {errors.length > 0 ? (
        <ul className="umb-errors" role="alert">
          {errors.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
