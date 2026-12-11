/** Pure helpers of the practice screens. */
export type Activity =
  | { kind: 'cards'; topic?: string }
  | { kind: 'quiz'; id: string }
  | { kind: 'mock'; id: string }
  | { kind: 'teach'; topic: string }

/** `75` → `1:15`, `3900` → `1:05:00`; negative values are shown as zero. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const pad = (n: number): string => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

export const shortDay = (iso: string): string => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', day: 'numeric', month: 'short' }).format(new Date(iso))
