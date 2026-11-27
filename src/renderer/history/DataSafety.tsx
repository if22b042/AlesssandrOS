import { useCallback, useState, type FormEvent } from 'react'
import type { BackupInfo } from '../../main/history/HistoryService'
import type { Settings } from '../../shared/types'
import { messageOf, useAsync } from '../tito/useAsync'
import { Button, ErrorState, Field, Skeleton } from '../ui'
import { backupIsStale, formatBytes, formatWhen } from './route'

interface Props {
  settings: Settings
  onSettings: (s: Settings) => void
}

/** Settings, Data safety: backup targets, backups, restore a backup, integrity (FR-SYN-10, NFR-REL-02). */
export function DataSafety({ settings, onSettings }: Props) {
  const load = useCallback(async () => {
    const [backups, status] = await Promise.all([window.aos.invoke('history:list-backups'), window.aos.invoke('history:status')])
    return { backups, status }
  }, [])
  const info = useAsync(load)
  const [entry, setEntry] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<BackupInfo | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const targets = settings.backupTargets ?? []

  async function run(key: string, work: () => Promise<string>): Promise<void> {
    setBusy(key)
    setMessage(null)
    try {
      setMessage({ ok: true, text: await work() })
      info.reload()
    } catch (e) {
      setMessage({ ok: false, text: messageOf(e) })
    } finally {
      setBusy(null)
    }
  }

  const saveTargets = (next: string[]): Promise<void> =>
    window.aos.invoke('shell:set-settings', { backupTargets: next }).then(onSettings)

  function addTarget(e: FormEvent): void {
    e.preventDefault()
    const value = entry.trim()
    if (value === '' || targets.includes(value)) return
    setEntry('')
    void run('targets', async () => {
      await saveTargets([...targets, value])
      return 'Backup folder added. It is used from the next backup and after a restart.'
    })
  }

  const status = info.data?.status
  const backups = info.data?.backups ?? []
  const newest = backups[0]?.time ?? null
  const stale = info.state === 'full' && status?.available === true && backupIsStale(newest, new Date())

  return (
    <div className="settings-group data-safety">
      <h2>Data safety</h2>
      <p className="settings-note">Every change is kept in history. Backups are full copies of the data folder on other disks.</p>

      {info.state === 'loading' ? (
        <Skeleton width="20rem" height="2.75rem" />
      ) : info.state === 'error' ? (
        <ErrorState title="Backup details did not load." detail={info.error} onRetry={info.reload} />
      ) : status?.available === false ? (
        <p className="settings-note">Version history is switched off because git is not installed. Install git and restart the app.</p>
      ) : (
        <>
          <p>
            {newest ? `Last backup ${formatWhen(newest)}, ${formatBytes(backups[0]?.sizeBytes ?? 0)}.` : 'No backup has been made yet.'}
          </p>
          {stale ? <p className="settings-note" role="status">The last backup is more than 3 days old. Back up now to be safe.</p> : null}
          <p className="settings-note">
            {status?.integrity ? (status.integrity.ok ? 'History is healthy: no problems found.' : `History needs a look: ${status.integrity.problems.join(' ')}`) : 'History has not been checked yet.'}
          </p>
          <div className="history-actions">
            <Button variant="secondary" busy={busy === 'now'} onClick={() => void run('now', async () => `Backup made, ${formatBytes((await window.aos.invoke('history:backup-now')).sizeBytes)}.`)}>
              Back up now
            </Button>
            <Button variant="quiet" busy={busy === 'check'} onClick={() => void run('check', async () => {
              const r = await window.aos.invoke('history:integrity-check')
              return r.ok ? 'History is healthy: no problems found.' : `History needs a look: ${r.problems.join(' ')}`
            })}>
              Check history
            </Button>
            <a className="settings-link" href="#history">Open history</a>
          </div>
        </>
      )}

      <h3>Backup folders</h3>
      {targets.length === 0 ? <p className="settings-note">Using the default folder next to the data folder.</p> : (
        <ul className="exclude-list">
          {targets.map((t) => (
            <li key={t} className="exclude-item">
              <span className="exclude-name">{t}</span>
              <Button variant="quiet" disabled={busy === 'targets'} aria-label={`Remove ${t}`} onClick={() => void run('targets', async () => { await saveTargets(targets.filter((x) => x !== t)); return 'Backup folder removed. Existing backups stay where they are.' })}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form className="exclude-add" onSubmit={addTarget}>
        <Field label="Add a backup folder" hint="A full path, ideally on another disk." value={entry} onChange={(e) => setEntry(e.target.value)} />
        <Button type="submit" disabled={entry.trim() === '' || busy === 'targets'}>
          Add
        </Button>
      </form>

      {backups.length > 0 ? (
        <>
          <h3>Backups</h3>
          <ul className="exclude-list">
            {backups.map((b) => (
              <li key={b.id} className="exclude-item">
                <span className="exclude-name">
                  {formatWhen(b.time)}, {formatBytes(b.sizeBytes)}
                </span>
                <Button variant="quiet" aria-label={`Restore the backup of ${formatWhen(b.time)}`} onClick={() => { setMessage(null); setConfirm(b) }}>
                  Restore this backup
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {confirm ? (
        <div className="history-confirm" role="alertdialog" aria-label="Confirm backup restore">
          <p>
            Restore the backup of {formatWhen(confirm.time)}? The data folder becomes what it was then. This is saved as a new version, and what you have now stays in history. Files that are not in the backup move to the trash folder.
          </p>
          <div className="history-actions">
            <Button variant="primary" busy={busy === 'restore'} onClick={() => void run('restore', async () => { await window.aos.invoke('history:restore-backup', { id: confirm.id }); setConfirm(null); return 'Backup restored, saved as a new version.' })}>
              Restore this backup
            </Button>
            <Button variant="quiet" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {message ? <p className={message.ok ? 'history-ok' : 'history-bad'} role={message.ok ? 'status' : 'alert'}>{message.text}</p> : null}
    </div>
  )
}
