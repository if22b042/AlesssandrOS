import { useRef, useState, type ChangeEvent } from 'react'
import type { CourseInfo, CoursesResponse, UniFile } from '../../main/umberto/types'
import { Button, EmptyState, ErrorState, Field, Segmented, Skeleton } from '../ui'
import { useFiles, type Load } from './hooks'
import { badgeText, bytesToBase64, COLLECTIONS, formatDate, formatSize, isCollectionName, MAX_UPLOAD_BYTES, pickSemester } from './model'

export interface LibraryProps {
  courses: Load<CoursesResponse>
  onReloadCourses: () => void
  /** Bumped by the parent after a sync so the file list refetches. */
  refreshKey: number
  onOpen: (file: UniFile) => void
  onSync: () => void
  syncing: boolean
}

export function Library({ courses, onReloadCourses, refreshKey, onOpen, onSync, syncing }: LibraryProps) {
  const [semester, setSemester] = useState<string | null>(null)
  const [courseId, setCourseId] = useState<string | null>(null)

  if (courses.state === 'loading') {
    return (
      <div className="umb-skeleton" aria-busy="true" aria-label="Loading courses">
        <Skeleton width="16rem" height="2.75rem" />
        <Skeleton width="100%" height="3.5rem" />
        <Skeleton width="100%" height="3.5rem" />
        <Skeleton width="100%" height="3.5rem" />
      </div>
    )
  }
  if (courses.state === 'error') return <ErrorState title="Courses did not load." detail={courses.error} onRetry={onReloadCourses} />

  const data = courses.data
  const names = data.semesters.map((s) => s.semester)
  const tabs = [...names, ...(data.collections.length > 0 || names.length === 0 ? [COLLECTIONS] : [])]
  const shown = pickSemester(tabs, semester) ?? COLLECTIONS
  const list: CourseInfo[] = shown === COLLECTIONS ? data.collections : (data.semesters.find((s) => s.semester === shown)?.courses ?? [])
  const course = list.find((c) => c.id === courseId) ?? list[0] ?? null

  return (
    <div className="umb-library">
      {tabs.length > 1 ? (
        <Segmented
          label="Semester"
          options={tabs.map((t) => ({ value: t, label: t === COLLECTIONS ? 'Collections' : t }))}
          value={shown}
          onChange={(v) => {
            setSemester(v)
            setCourseId(null)
          }}
        />
      ) : null}

      {list.length === 0 ? (
        shown === COLLECTIONS ? (
          <div className="umb-empty">
            <EmptyState title="No collections yet. A collection holds your own PDFs outside any course." actionLabel="Sync now" onAction={onSync} />
            <AddFiles target={null} onDone={onReloadCourses} />
          </div>
        ) : (
          <EmptyState title="No courses in this semester yet. Sync with Moodle, or add your own files in a collection." actionLabel={syncing ? 'Syncing' : 'Sync now'} onAction={onSync} />
        )
      ) : (
        <div className="umb-split">
          <nav aria-label="Courses" className="umb-courses">
            <ul>
              {list.map((c) => (
                <li key={c.id}>
                  <button type="button" className="umb-course" aria-current={course?.id === c.id ? 'true' : undefined} onClick={() => setCourseId(c.id)}>
                    <span className="umb-course-name">{c.name}</span>
                    <span className="umb-course-meta">
                      {c.files} {c.files === 1 ? 'file' : 'files'}
                      {c.fresh > 0 ? `, ${c.fresh} new or updated` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {shown === COLLECTIONS ? <AddFiles target={null} onDone={onReloadCourses} /> : null}
          </nav>
          {course ? <Files course={course} refreshKey={refreshKey} onOpen={onOpen} onChanged={onReloadCourses} /> : null}
        </div>
      )}
    </div>
  )
}

function Files({ course, refreshKey, onOpen, onChanged }: { course: CourseInfo; refreshKey: number; onOpen: (f: UniFile) => void; onChanged: () => void }) {
  const { load, reload } = useFiles(course.id, refreshKey)
  return (
    <section className="umb-files" aria-label={`Files of ${course.name}`}>
      <header className="umb-files-head">
        <h2>{course.name}</h2>
        <AddFiles
          target={course.id}
          onDone={() => {
            reload()
            onChanged()
          }}
        />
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
          <Button variant="secondary" onClick={() => onOpen(file)} aria-label={`Read ${file.name}`}>
            Read
          </Button>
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
function AddFiles({ target, onDone }: { target: string | null; onDone: () => void }) {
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
      <Button variant={target === null ? 'secondary' : 'primary'} busy={busy} disabled={blocked} onClick={() => input.current?.click()}>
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
