import { useCallback, useEffect, useState } from 'react'
import type { MailStatus } from '../../main/wiring/types'
import type { Settings } from '../../shared/types'
import type { Importance } from '../../main/wiring/types'
import { useEntities } from '../lib/useEntities'
import { Button, EmptyState, ErrorState, Segmented, Skeleton } from '../ui'
import { RulesEditor } from './RulesEditor'
import {
  ACCOUNT_NAMES,
  accountLine,
  dayHeading,
  groupByDay,
  IMPORTANCE_OPTIONS,
  lookAtThis,
  senderName,
  timeText,
  toRows,
  viennaToday,
  webmailUrl,
  type MailRow,
} from './model'
import './emilio.css'

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

interface RowProps {
  row: MailRow
  detail: 'why' | 'summary'
  onCorrect: (row: MailRow, importance: Importance) => void
  onOpen: (row: MailRow) => void
}

function MailLine({ row, detail, onCorrect, onOpen }: RowProps) {
  const text = detail === 'why' ? row.why : undefined
  return (
    <li className="mail" data-ctx-label={`Mail: ${row.subject}`}>
      <button type="button" className="mail-open" onClick={() => onOpen(row)} aria-label={`Open in webmail: ${row.subject}`}>
        <span className="mail-from">{senderName(row.from)}</span>
        <span className="mail-subject">{row.subject}</span>
        <span className="mail-summary">{row.summary}</span>
        {text ? <span className="mail-why">{text}</span> : null}
        <span className="mail-meta">
          {ACCOUNT_NAMES[row.account]}, {timeText(row.date)}
        </span>
      </button>
      <Segmented
        label={`Importance of ${row.subject}`}
        options={IMPORTANCE_OPTIONS}
        value={row.level}
        onChange={(value) => onCorrect(row, value)}
      />
    </li>
  )
}

export function Emilio() {
  const days = useEntities('mail-day')
  const [status, setStatus] = useState<MailStatus | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)

  useEffect(() => {
    let active = true
    window.aos.invoke('mail:status').then(
      (s) => active && setStatus(s),
      () => undefined,
    )
    window.aos.invoke('shell:get-settings').then(
      (s) => active && setSettings(s),
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [])

  const syncNow = useCallback(async () => {
    setSyncing(true)
    setNote(null)
    try {
      setStatus(await window.aos.invoke('mail:sync-now'))
      days.reload()
    } catch (e) {
      setNote(`Sync did not finish. ${message(e)}`)
    } finally {
      setSyncing(false)
    }
  }, [days])

  async function correct(row: MailRow, importance: Importance): Promise<void> {
    setNote(null)
    try {
      await window.aos.invoke('mail:correct', { date: row.day, messageId: row.messageId, importance })
    } catch (e) {
      setNote(`The correction was not saved. ${message(e)}`)
    }
  }

  function open(row: MailRow): void {
    const url = webmailUrl(row)
    window.aos.invoke('shell:open-external', { url }).catch(() => {
      void navigator.clipboard?.writeText(url).then(
        () => setNote('The browser did not open. The webmail link is copied: paste it in your browser.'),
        () => setNote('The browser did not open.'),
      )
    })
  }

  const today = viennaToday(new Date())
  const rows = toRows(days.items.map((f) => f.frontmatter))
  const important = lookAtThis(rows, today)
  const groups = groupByDay(rows)
  const accounts: { key: 'gmail' | 'sogo'; set: boolean }[] = [
    { key: 'gmail', set: settings?.mail?.gmail !== undefined },
    { key: 'sogo', set: settings?.mail?.sogo !== undefined },
  ]

  return (
    <section className="screen-body emilio">
      <header className="emilio-head">
        <h1>Emilio</h1>
        <Button variant="primary" busy={syncing} onClick={() => void syncNow()}>
          Sync now
        </Button>
      </header>

      <ul className="accounts" aria-label="Accounts">
        {accounts.map((a) => (
          <li key={a.key} className="account">
            <span className="account-name">{ACCOUNT_NAMES[a.key]}</span>
            <span className="account-status">
              {settings === null || status === null
                ? 'Checking'
                : a.set
                  ? accountLine(status.accounts[a.key], status.syncing)
                  : 'Not set up yet. Add it in Settings.'}
            </span>
          </li>
        ))}
      </ul>
      {note !== null ? (
        <p className="emilio-note" role="status">
          {note}
        </p>
      ) : null}

      {days.state === 'loading' ? (
        <div className="emilio-skeleton" aria-hidden="true">
          <Skeleton height="1.5rem" width="12rem" />
          <Skeleton height="4.5rem" />
          <Skeleton height="4.5rem" />
        </div>
      ) : days.state === 'error' ? (
        <ErrorState title="Mail did not load." detail={days.error} onRetry={days.reload} />
      ) : days.state === 'empty' ? (
        <EmptyState title="No mail summaries yet. They appear after the first sync." actionLabel="Sync now" onAction={() => void syncNow()} />
      ) : (
        <>
          <div className="emilio-section">
            <h2>Look at this</h2>
            {important.length === 0 ? (
              <p className="emilio-quiet">Nothing important this week.</p>
            ) : (
              <ul className="mail-list">
                {important.map((r) => (
                  <MailLine key={`${r.day}:${r.messageId}`} row={r} detail="why" onCorrect={(x, v) => void correct(x, v)} onOpen={open} />
                ))}
              </ul>
            )}
          </div>
          {groups.map((g) => (
            <div key={g.day} className="emilio-section">
              <h2>{dayHeading(g.day, today)}</h2>
              <ul className="mail-list">
                {g.rows.map((r) => (
                  <MailLine key={`${r.day}:${r.messageId}`} row={r} detail="summary" onCorrect={(x, v) => void correct(x, v)} onOpen={open} />
                ))}
              </ul>
            </div>
          ))}
        </>
      )}

      <RulesEditor />
    </section>
  )
}
