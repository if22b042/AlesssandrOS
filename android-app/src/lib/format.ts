const TZ = 'Europe/Vienna'
const time = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const day = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' })

/** 07:30 in Vienna time, the same clock the PC plans in. */
export const clock = (iso: string): string => time.format(new Date(iso))

export const longDate = (date: string): string => day.format(new Date(`${date}T12:00:00Z`))

export function ago(iso: string | null, now: Date = new Date()): string {
  if (!iso) return 'Not synced yet'
  const min = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000))
  if (min < 1) return 'Synced just now'
  if (min < 60) return `Synced ${min} min ago`
  const h = Math.floor(min / 60)
  return h < 24 ? `Synced ${h} h ago` : 'Synced more than a day ago'
}
