import { useCallback, useState } from 'react'
import type { ConflictKeep, SyncConflict } from '../../shared/history/types'
import { messageOf, useAsync } from '../tito/useAsync'
import { Button, EmptyState, ErrorState, Skeleton } from '../ui'
import { formatWhen } from './route'

function Side({ title, path, modified, text, exists, keepLabel, busy, onKeep }: { title: string; path: string; modified: string | null; text: string | null; exists: boolean; keepLabel: string; busy: boolean; onKeep: () => void }) {
  return (
    <section className="conflict-side">
      <h3>{title}</h3>
      <p className="history-note">
        {path}
        {modified ? `, changed ${formatWhen(modified)}` : ''}
      </p>
      {!exists ? <p className="history-note">This file no longer exists.</p> : text === null ? <p className="history-note">Not shown: not a text file or too large.</p> : <pre className="conflict-text">{text}</pre>}
      <Button variant="secondary" busy={busy} disabled={!exists} onClick={onKeep}>
        {keepLabel}
      </Button>
    </section>
  )
}

/** Syncthing conflict files next to their originals; keep either side, the other goes to the trash folder (FR-SYN-04). */
export function Conflicts() {
  const load = useCallback((): Promise<SyncConflict[]> => window.aos.invoke('conflicts:list'), [])
  const list = useAsync(load)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function keep(c: SyncConflict, side: ConflictKeep): Promise<void> {
    setBusy(`${c.conflictPath}:${side}`)
    setMessage(null)
    try {
      await window.aos.invoke('conflicts:resolve', { conflictPath: c.conflictPath, keep: side })
      setMessage({ ok: true, text: `Kept ${side === 'original' ? 'the current file' : 'the other copy'} for ${c.originalPath}. The other went to the trash folder.` })
      list.reload()
    } catch (e) {
      setMessage({ ok: false, text: messageOf(e) })
    } finally {
      setBusy(null)
    }
  }

  if (list.state === 'loading') return <Skeleton height="10rem" />
  if (list.state === 'error') return <ErrorState title="The conflicts did not load." detail={list.error} onRetry={list.reload} />
  const conflicts = list.data ?? []
  return (
    <div className="history-stack">
      <p className="history-note">When two devices change a file at once, sync keeps both. Choose one; the other goes to the trash folder and history keeps it too.</p>
      {message ? <p className={message.ok ? 'history-ok' : 'history-bad'} role={message.ok ? 'status' : 'alert'}>{message.text}</p> : null}
      {conflicts.length === 0 ? (
        <EmptyState title="No sync conflicts. Both devices agree on every file." actionLabel="Check again" onAction={list.reload} />
      ) : (
        conflicts.map((c) => (
          <article key={c.conflictPath} className="conflict">
            <h2 className="conflict-title">{c.originalPath}</h2>
            <div className="conflict-sides">
              <Side title="Current file" path={c.originalPath} modified={c.originalModified} text={c.originalText} exists={c.originalExists} keepLabel="Keep this one" busy={busy === `${c.conflictPath}:original`} onKeep={() => void keep(c, 'original')} />
              <Side title="Other copy" path={c.conflictPath} modified={c.conflictModified} text={c.conflictText} exists keepLabel="Keep this one" busy={busy === `${c.conflictPath}:conflict`} onKeep={() => void keep(c, 'conflict')} />
            </div>
          </article>
        ))
      )}
    </div>
  )
}
