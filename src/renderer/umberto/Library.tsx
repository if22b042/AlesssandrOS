import { useState } from 'react'
import type { CourseInfo, CoursesResponse, UniFile } from '../../main/umberto/types'
import { EmptyState, ErrorState, Segmented, Skeleton } from '../ui'
import { AddFiles, FileList } from './FileList'
import type { Load } from './hooks'
import { COLLECTIONS, pickSemester } from './model'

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
          {course ? <FileList course={course} refreshKey={refreshKey} onOpen={onOpen} onChanged={onReloadCourses} /> : null}
        </div>
      )}
    </div>
  )
}
