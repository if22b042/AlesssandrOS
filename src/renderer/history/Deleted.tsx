import { useCallback, useState } from 'react'
import { messageOf, useAsync } from '../tito/useAsync'
import { Button, EmptyState, ErrorState, Skeleton } from '../ui'
import { formatWhen } from './route'

/** Files that were removed and no longer exist, with a way back (FR-SYN-15). */
export function Deleted() {
  const load = useCallback(() => window.aos.invoke('history:deleted-files', { scopePath: '.' }), [])
  const list = useAsync(load)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function bringBack(path: string, deletedIn: string): Promise<void> {
    setBusy(path)
    setMessage(null)
    try {
      const versions = await window.aos.invoke('history:file-history', { path })
      const at = versions.findIndex((v) => v.commit === deletedIn)
      const last = at >= 0 ? versions[at + 1] : versions[1]
      if (!last) throw new Error('No earlier version of this file was found.')
      await window.aos.invoke('history:restore-file', { path, version: last.commit })
      setMessage({ ok: true, text: `${path} is back, saved as a new version.` })
      list.reload()
    } catch (e) {
      setMessage({ ok: false, text: messageOf(e) })
    } finally {
      setBusy(null)
    }
  }

  if (list.state === 'loading') {
    return (
      <div className="history-skeleton">
        <Skeleton height="2.75rem" />
        <Skeleton height="2.75rem" />
      </div>
    )
  }
  if (list.state === 'error') return <ErrorState title="The deleted files did not load." detail={list.error} onRetry={list.reload} />
  const files = list.data ?? []
  return (
    <div className="history-stack">
      <p className="history-note">Removed files stay in history. Bringing one back adds it as a new version.</p>
      {message ? <p className={message.ok ? 'history-ok' : 'history-bad'} role={message.ok ? 'status' : 'alert'}>{message.text}</p> : null}
      {files.length === 0 ? (
        <EmptyState title="No deleted files. Anything removed from the data folder shows up here." actionLabel="Check again" onAction={list.reload} />
      ) : (
        <ul className="timeline">
          {files.map((f) => (
            <li key={f.path} className="timeline-row">
              <span className="timeline-pick">
                <span className="timeline-when">{f.path}</span>
                <span className="timeline-reason">Removed {formatWhen(f.time)}</span>
              </span>
              <Button variant="secondary" busy={busy === f.path} aria-label={`Bring back ${f.path}`} onClick={() => void bringBack(f.path, f.deletedIn)}>
                Bring back
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
