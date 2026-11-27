import { clock, longDate, ago } from '../lib/format'
import { useApp } from '../state'
import { Button, Note, Switch } from '../ui'

export function Today({ goTo }: { goTo(tab: 'pair'): void }) {
  const { settings, client, today, syncing, last, lastSyncAt, queue, sync, update, tick } = useApp()
  void tick
  const waiting = queue.size() + queue.held().length

  if (!client) {
    return (
      <section className="screen">
        <h1>Today</h1>
        <p className="lead">Pair this phone with your PC to see your day.</p>
        <Button variant="primary" onClick={() => goTo('pair')}>
          Pair with PC
        </Button>
      </section>
    )
  }

  const blocks = today?.blocks ?? []
  const todayBlocks = blocks.filter((b) => b.day === 'today')
  const tomorrowBlocks = blocks.filter((b) => b.day === 'tomorrow')
  const alarm = today?.alarm ?? null

  return (
    <section className="screen">
      <header className="screen-head">
        <h1>Today</h1>
        {today ? <p className="date">{longDate(today.date)}</p> : null}
      </header>

      <div className="status-row">
        <p className="status">{syncing ? 'Syncing' : ago(lastSyncAt)}</p>
        <Button busy={syncing} onClick={() => void sync()}>
          Sync now
        </Button>
      </div>
      {last && last.status !== 'ok' ? <Note tone="error">{last.message}</Note> : null}
      {waiting > 0 ? <Note>{waiting} item{waiting === 1 ? '' : 's'} waiting to be sent to the PC.</Note> : null}

      {today === null ? (
        <p className="empty">{syncing ? 'Loading your day.' : 'No plan on this phone yet. Sync when the PC is on.'}</p>
      ) : (
        <>
          {today.next ? (
            <div className="next">
              <h2>Next</h2>
              <p className="figure">{clock(today.next.start)}</p>
              <p>
                {today.next.title}, until {clock(today.next.end)}
              </p>
            </div>
          ) : (
            <p className="empty">Nothing else planned today.</p>
          )}

          <BlockList title="Today" blocks={todayBlocks} />
          <BlockList title="Tomorrow" blocks={tomorrowBlocks} />

          <div className="alarm">
            <h2>Morning alarm</h2>
            {alarm ? (
              <p>
                Suggested <span className="figure-inline">{alarm.text}</span>, one hour before {alarm.firstBlockTitle} at {clock(alarm.firstBlockStart)}.
                {alarm.cutsSleep ? ' This cuts into your sleep window.' : ''}
              </p>
            ) : (
              <p className="note">No block tomorrow, so no alarm to suggest.</p>
            )}
            <Switch label="Set my alarm from the plan" checked={settings.alarmFromPlan} onChange={(v) => update({ alarmFromPlan: v })} />
          </div>
        </>
      )}
    </section>
  )
}

function BlockList({ title, blocks }: { title: string; blocks: { id: string; title: string; start: string; end: string; status: string; location?: string }[] }) {
  if (blocks.length === 0) return null
  return (
    <div className="blocks">
      <h2>{title}</h2>
      <ul>
        {blocks.map((b) => (
          <li key={b.id} className={b.status === 'done' || b.status === 'auto-done' ? 'is-done' : undefined}>
            <span className="time">
              {clock(b.start)} to {clock(b.end)}
            </span>
            <span className="what">{b.title}</span>
            {b.location ? <span className="where">{b.location}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
