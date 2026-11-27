import { useCallback, useState } from 'react'
import type { HistoryEntry } from '../../main/history/HistoryService'
import { messageOf, useAsync } from '../tito/useAsync'
import { Button, EmptyState, ErrorState, Skeleton } from '../ui'
import { cellMark, diffCounts, toColumns, type DiffCell } from './diffModel'
import { formatWhen } from './route'

function Cell({ cell }: { cell: DiffCell }) {
  return (
    <div className="diff-cell" data-kind={cell.kind}>
      <span className="diff-no">{cell.line ?? ''}</span>
      <span className="diff-mark">{cellMark(cell.kind)}</span>
      <span className="diff-text">{cell.text}</span>
    </div>
  )
}

function Diff({ path, older, newer }: { path: string; older: string; newer: string }) {
  const load = useCallback(() => window.aos.invoke('history:diff', { path, a: older, b: newer }), [path, older, newer])
  const diff = useAsync(load)
  if (diff.state === 'loading') return <Skeleton height="8rem" />
  if (diff.state === 'error') return <ErrorState title="The comparison did not load." detail={diff.error} onRetry={diff.reload} />
  const rows = toColumns(diff.data?.patch ?? '')
  if (rows.length === 0) return <p className="history-note">These two versions have the same text.</p>
  const counts = diffCounts(rows)
  return (
    <div className="diff" role="group" aria-label={`Differences, ${counts.removed} lines removed, ${counts.added} lines added`}>
      <p className="history-note">
        {counts.removed} removed, {counts.added} added
      </p>
      <div className="diff-head">
        <span>Older version</span>
        <span>Newer version</span>
      </div>
      <div className="diff-body">
        {rows.map((row, i) => (
          <div className="diff-row" key={i}>
            <Cell cell={row.left} />
            <Cell cell={row.right} />
          </div>
        ))}
      </div>
    </div>
  )
}

/** Versions of one file, newest first; pick two to compare; restore one (FR-SYN-13, FR-SYN-14). */
export function FileTimeline({ path }: { path: string }) {
  const load = useCallback((): Promise<HistoryEntry[]> => window.aos.invoke('history:file-history', { path }), [path])
  const list = useAsync(load)
  const [chosen, setChosen] = useState<string[] | null>(null)
  const [confirm, setConfirm] = useState<HistoryEntry | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const entries = list.data ?? []
  const first = entries[0]?.commit
  const second = entries[1]?.commit

  const picked = chosen ?? (first && second ? [first, second] : [])

  function toggle(commit: string): void {
    setChosen(picked.includes(commit) ? picked.filter((c) => c !== commit) : [...picked.slice(-1), commit])
  }

  async function restore(entry: HistoryEntry): Promise<void> {
    setBusy(true)
    try {
      await window.aos.invoke('history:restore-file', { path, version: entry.commit })
      setResult({ ok: true, text: `Restored. The file is back as it was on ${formatWhen(entry.time)}, saved as a new version.` })
      setConfirm(null)
      list.reload()
    } catch (e) {
      setResult({ ok: false, text: messageOf(e) })
    } finally {
      setBusy(false)
    }
  }

  if (list.state === 'loading') {
    return (
      <div className="history-skeleton">
        <Skeleton height="2.75rem" />
        <Skeleton height="2.75rem" />
        <Skeleton height="2.75rem" />
      </div>
    )
  }
  if (list.state === 'error') return <ErrorState title="The versions did not load." detail={list.error} onRetry={list.reload} />
  if (entries.length === 0) return <EmptyState title={`No saved versions of ${path} yet. Versions appear a minute after a change.`} actionLabel="Check again" onAction={list.reload} />

  const indexOf = (c: string): number => entries.findIndex((e) => e.commit === c)
  const [older, newer] = picked.length === 2 ? [...picked].sort((x, y) => indexOf(y) - indexOf(x)) : [null, null]

  return (
    <div className="history-stack">
      <p className="history-note">History keeps every version. Restoring never deletes anything: the current text stays in the list.</p>
      <ul className="timeline">
        {entries.map((entry, i) => (
          <li key={entry.commit} className="timeline-row" data-picked={picked.includes(entry.commit) || undefined}>
            <label className="timeline-pick">
              <input type="checkbox" checked={picked.includes(entry.commit)} onChange={() => toggle(entry.commit)} />
              <span className="timeline-when">{formatWhen(entry.time)}</span>
              <span className="timeline-reason">{entry.reason}</span>
              <span className="timeline-device">{entry.device ?? ''}</span>
            </label>
            {i === 0 ? (
              <span className="timeline-now">Current</span>
            ) : (
              <Button variant="quiet" aria-label={`Restore the version of ${formatWhen(entry.time)}`} onClick={() => { setResult(null); setConfirm(entry) }}>
                Restore this version
              </Button>
            )}
          </li>
        ))}
      </ul>

      {confirm ? (
        <div className="history-confirm" role="alertdialog" aria-label="Confirm restore">
          <p>
            Bring back {path} as it was on {formatWhen(confirm.time)}? This creates a new version. The text you have now stays in history, so nothing is lost.
          </p>
          <div className="history-actions">
            <Button variant="primary" busy={busy} onClick={() => void restore(confirm)}>
              Restore this version
            </Button>
            <Button variant="quiet" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {result ? (
        <p className={result.ok ? 'history-ok' : 'history-bad'} role={result.ok ? 'status' : 'alert'}>
          {result.text}
        </p>
      ) : null}

      {older && newer ? <Diff path={path} older={older} newer={newer} /> : <p className="history-note">Tick two versions to see what changed between them.</p>}
    </div>
  )
}
