/** Owner: U4. Plain-words summary of an interpreted action. Pure; `now` is passed in. */
import type { CommandAction } from '../../shared/command'
import { addDays, viennaNow, viennaWallClock } from '../../shared/command/vienna'

const dayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })

export function dayWord(date: string, today: string): string {
  if (date === today) return 'today'
  if (date === addDays(today, 1)) return 'tomorrow'
  return dayFmt.format(new Date(`${date}T00:00:00Z`))
}

function clock(iso: string): { date: string; time: string } {
  return viennaWallClock(Date.parse(iso))
}

export function describeAction(action: CommandAction, now: string | Date): string {
  const today = viennaNow(now).date
  switch (action.action) {
    case 'create-block': {
      const s = clock(action.start)
      let end = ''
      if (action.end !== undefined) end = `–${clock(action.end).time}`
      else if (action.durationMin !== undefined) end = `–${viennaWallClock(Date.parse(action.start) + action.durationMin * 60_000).time}`
      return `New block: ${action.title}, ${dayWord(s.date, today)} ${s.time}${end}`
    }
    case 'create-milestone':
      return `New milestone: ${action.title}, ${dayWord(action.date, today)}${action.time ? ` ${action.time}` : ''}`
    case 'create-recurring': {
      const { n, unit } = action.every
      return `New recurring task: ${action.title}, every ${n === 1 ? unit.slice(0, -1) : `${n} ${unit}`}`
    }
    case 'add-thought':
      return `Save thought: ${action.text}`
    case 'add-todo':
      return `To-do for ${action.project}: ${action.text}`
    case 'open':
      return `Open ${action.target}`
    case 'add-to-umberto':
      return `Add to Umberto: ${action.text}`
    case 'log-workout': {
      const parts = action.sport === 'lifting' ? `${action.sets?.length ?? 0} sets` : `${action.splits?.length ?? 0} splits`
      return `Log workout: ${action.title ?? (action.sport === 'lifting' ? 'Lifting' : 'Run')}, ${parts}`
    }
    case 'search':
      return `Search for ${action.query}`
    case 'unknown':
      return 'I did not understand that'
  }
}
