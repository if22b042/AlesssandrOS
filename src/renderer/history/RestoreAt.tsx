import { useState } from 'react'
import type { RestorePreview } from '../../shared/history/types'
import { messageOf } from '../tito/useAsync'
import { Button, Field, Segmented } from '../ui'
import { formatWhen, localInstant } from './route'

function FileList({ title, files, note }: { title: string; files: string[]; note: string }) {
  return (
    <section className="preview-group">
      <h3>
        {title} ({files.length})
      </h3>
      <p className="history-note">{note}</p>
      {files.length === 0 ? <p className="history-note">None.</p> : <ul className="preview-files">{files.map((f) => <li key={f}>{f}</li>)}</ul>}
    </section>
  )
}

/** Restore everything (or one folder) as of a moment: preview first, then confirm (FR-SYN-16). */
export function RestoreAt() {
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [scope, setScope] = useState<'all' | 'folder'>('all')
  const [folder, setFolder] = useState('')
  const [preview, setPreview] = useState<RestorePreview | null>(null)
  const [busy, setBusy] = useState<'preview' | 'restore' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const instant = localInstant(date, time)
  const scopePath = scope === 'all' ? '.' : folder.trim().replace(/^\/+|\/+$/g, '')
  const ready = instant !== null && scopePath !== ''

  async function show(): Promise<void> {
    if (!ready) return
    setBusy('preview')
    setError(null)
    setDone(null)
    try {
      setPreview(await window.aos.invoke('history:restore-preview', { scopePath, isoTime: instant }))
    } catch (e) {
      setPreview(null)
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  async function apply(): Promise<void> {
    if (!ready) return
    setBusy('restore')
    setError(null)
    try {
      await window.aos.invoke('history:restore-at', { scopePath, isoTime: instant })
      setDone(`Restored ${scope === 'all' ? 'everything' : scopePath} as of ${formatWhen(instant)}. It is saved as a new version.`)
      setPreview(null)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  const total = preview ? preview.comeBack.length + preview.toTrash.length + preview.change.length : 0

  return (
    <div className="history-stack">
      <p className="history-note">Pick a moment and see what would change before anything does. Files that did not exist then go to the trash folder, not away.</p>
      <div className="history-form">
        <Field label="Date" type="date" value={date} onChange={(e) => { setDate(e.target.value); setPreview(null) }} />
        <Field label="Time" type="time" value={time} onChange={(e) => { setTime(e.target.value); setPreview(null) }} />
        <Segmented
          label="Scope"
          options={[{ value: 'all', label: 'Everything' }, { value: 'folder', label: 'One folder' }]}
          value={scope}
          onChange={(v) => { setScope(v); setPreview(null) }}
        />
        {scope === 'folder' ? <Field label="Folder" hint="Relative to the data folder, for example goals" value={folder} onChange={(e) => { setFolder(e.target.value); setPreview(null) }} /> : null}
      </div>
      <div className="history-actions">
        <Button variant="secondary" busy={busy === 'preview'} disabled={!ready} onClick={() => void show()}>
          Show what would change
        </Button>
      </div>

      {error ? <p className="history-bad" role="alert">{error}</p> : null}
      {done ? <p className="history-ok" role="status">{done}</p> : null}

      {preview ? (
        <div className="history-stack">
          <p>
            The version used is from {formatWhen(preview.versionTime)}. {total === 0 ? 'Nothing would change.' : `${total} files would change.`}
          </p>
          <FileList title="Come back" files={preview.comeBack} note="Missing now, restored from that time." />
          <FileList title="Move to trash" files={preview.toTrash} note="Did not exist then. Moved to the trash folder, not deleted." />
          <FileList title="Change" files={preview.change} note="Their text returns to how it was." />
          {total > 0 ? (
            <div className="history-confirm" role="group" aria-label="Confirm restore">
              <p>This creates a new version. Everything as it is now stays in history, so you can undo this.</p>
              <div className="history-actions">
                <Button variant="primary" busy={busy === 'restore'} onClick={() => void apply()}>
                  Restore {scope === 'all' ? 'everything' : scopePath} to this time
                </Button>
                <Button variant="quiet" onClick={() => setPreview(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
