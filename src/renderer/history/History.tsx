import { useState, type FormEvent } from 'react'
import { useRoute } from '../app/useRoute'
import { Button, Field, Segmented } from '../ui'
import { Conflicts } from './Conflicts'
import { Deleted } from './Deleted'
import { FileTimeline } from './FileTimeline'
import { RestoreAt } from './RestoreAt'
import { formatHistoryHash, parseHistoryRoute } from './route'
import './history.css'

type Tab = 'file' | 'restore' | 'deleted' | 'conflicts'

const TABS = [
  { value: 'file', label: 'A file' },
  { value: 'restore', label: 'Restore to a time' },
  { value: 'deleted', label: 'Deleted files' },
  { value: 'conflicts', label: 'Sync conflicts' },
] as const

/** `#history`, `#history/file/<path>`: timeline, restore, deleted files and sync conflicts (U10). */
export function History() {
  useRoute() // re-render when the hash changes
  const fromHash = parseHistoryRoute(window.location.hash).path
  return <HistoryScreen key={fromHash} path={fromHash} />
}

function HistoryScreen({ path }: { path: string }) {
  const [tab, setTab] = useState<Tab>('file')
  const [draft, setDraft] = useState(path)

  function open(e: FormEvent): void {
    e.preventDefault()
    const next = draft.trim().replace(/\\/g, '/').replace(/^\/+/, '')
    if (next !== '') window.location.hash = formatHistoryHash(next)
  }

  return (
    <section className="screen-body history">
      <header className="screen-head">
        <h1>History</h1>
        <p className="history-note">Every change to your data is kept. Look back, compare, restore.</p>
      </header>
      <Segmented label="History view" options={TABS} value={tab} onChange={setTab} />
      {tab === 'file' ? (
        <div className="history-stack">
          <form className="history-form" onSubmit={open}>
            <Field label="File" hint="Path inside the data folder, for example goals/health.md" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <Button type="submit" disabled={draft.trim() === ''}>
              Show versions
            </Button>
          </form>
          {path !== '' ? <FileTimeline key={path} path={path} /> : <p className="history-note">Name a file to see its versions. From Filippo, the History button opens it directly.</p>}
        </div>
      ) : tab === 'restore' ? (
        <RestoreAt />
      ) : tab === 'deleted' ? (
        <Deleted />
      ) : (
        <Conflicts />
      )}
    </section>
  )
}
