import { useEffect, useRef, useState } from 'react'
import type { UniFile } from '../../main/umberto/types'
import { Button, ErrorState } from '../ui'
import { useCourses, useMoodle } from './hooks'
import { Library } from './Library'
import { lastSyncText } from './model'
import { Reader } from './Reader'
import { SignIn } from './SignIn'
import { SubjectsHome } from './SubjectPage'
import { viennaDate } from '../../shared/plans/clock'
import { Home } from './home/Home'
import { ReviewPage } from './home/ReviewPage'
import { CardsReview } from './practice/CardsReview'
import { fileFromPath, rememberSubject } from './subjectModel'
import './umberto.css'

type View = { kind: 'home' } | { kind: 'subject' } | { kind: 'library' } | { kind: 'due' } | { kind: 'review'; course: string; milestoneId: string }

const today = (): string => viennaDate(Date.now())

export function Umberto() {
  const [open, setOpen] = useState<{ file: UniFile; page?: number } | null>(null)
  const [view, setView] = useState<View>({ kind: 'home' })
  const courses = useCourses()
  const moodle = useMoodle()
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const status = moodle.load.state === 'ready' ? moodle.load.data : null
  const syncing = syncBusy || status?.syncing === true

  // A finished sync changes the folders: refetch courses and files.
  const wasSyncing = useRef(false)
  useEffect(() => {
    if (wasSyncing.current && !syncing) {
      courses.reload()
      setRefreshKey((n) => n + 1)
    }
    wasSyncing.current = syncing
  }, [syncing]) // eslint-disable-line react-hooks/exhaustive-deps -- react only to the sync ending

  async function syncNow(): Promise<void> {
    setSyncError(null)
    setSyncBusy(true)
    try {
      await window.aos.invoke('moodle:sync-now')
    } catch {
      setSyncError('Moodle not reachable')
    } finally {
      setSyncBusy(false)
      moodle.reload()
    }
  }

  if (open !== null) {
    return (
      <div className="screen-body umberto">
        <Reader
          key={open.file.path}
          file={open.file}
          startPage={open.page}
          onClose={() => {
            setOpen(null)
            courses.reload()
            setRefreshKey((n) => n + 1)
          }}
        />
      </div>
    )
  }

  const review = (course: string, milestoneId: string): void => setView({ kind: 'review', course, milestoneId })
  const openPath = (path: string, page?: number): void => setOpen({ file: fileFromPath(path), page })

  const signedOut = status !== null && !status.signedIn
  const expired = status !== null && status.signedIn && /sign in again|not signed in/i.test(status.lastError ?? '')

  return (
    <section className="screen-body umberto">
      <header className="screen-head umb-head">
        <div>
          <h1>Umberto</h1>
          <p className="screen-sub">{status === null ? 'University' : status.signedIn ? lastSyncText(status.lastRun, new Date()) : 'Not signed in to Moodle'}</p>
        </div>
        <div className="umb-row">
          <Button variant="secondary" busy={syncing} disabled={status === null || !status.signedIn} onClick={() => void syncNow()}>
            Sync now
          </Button>
        </div>
      </header>

      {moodle.load.state === 'error' ? (
        <ErrorState title="Moodle status did not load." detail={moodle.load.error} onRetry={moodle.reload} />
      ) : signedOut || expired ? (
        <SignIn expired={expired} onSignedIn={moodle.reload} />
      ) : status?.lastError ? (
        <p className="umb-note umb-warn" role="status">
          The last sync did not finish. {status.lastError}
        </p>
      ) : null}
      {syncError !== null ? (
        <p className="field-error" role="alert">
          {syncError}
        </p>
      ) : null}

      {view.kind !== 'home' && view.kind !== 'subject' ? (
        <p>
          <Button variant="quiet" onClick={() => setView({ kind: 'home' })}>
            Back to home
          </Button>
        </p>
      ) : null}
      {view.kind === 'library' ? (
        <Library courses={courses.load} onReloadCourses={courses.reload} refreshKey={refreshKey} onOpen={(file) => setOpen({ file })} onSync={() => void syncNow()} syncing={syncing} />
      ) : view.kind === 'subject' ? (
        <SubjectsHome refreshKey={refreshKey} onOpenFile={(file, page) => setOpen({ file, page })} onReview={review} onHome={() => setView({ kind: 'home' })} />
      ) : view.kind === 'review' ? (
        <ReviewPage course={view.course} milestoneId={view.milestoneId} today={today()} onOpen={openPath} />
      ) : view.kind === 'due' ? (
        <CardsReview onExit={() => setView({ kind: 'home' })} />
      ) : (
        <Home
          refreshKey={refreshKey}
          today={today()}
          onSubject={(course) => {
            rememberSubject(localStorage, course)
            setView({ kind: 'subject' })
          }}
          onReview={review}
          onOpen={openPath}
          onDue={() => setView({ kind: 'due' })}
          onShowLibrary={() => setView({ kind: 'library' })}
        />
      )}
    </section>
  )
}
