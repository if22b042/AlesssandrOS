/** Month grid, year timeline and goal progress. Pure: no DOM. Week starts Monday, week numbers are ISO. */
import { concreteBlocks } from '../../shared/rituals'
import { isoWeek } from '../../shared/time'
import type { Block, Goal, Milestone } from '../../shared/types'
import { addDays, daysBetween, weekDates } from './dates'

export interface MonthDay {
  date: string
  inMonth: boolean
}

export interface MonthWeek {
  /** ISO week number of the row. */
  week: number
  days: MonthDay[]
}

/** Weeks (Monday first) covering a month; `month` is 1-12. Edge rows hold days of the neighbouring months. */
export function monthGrid(year: number, month: number): MonthWeek[] {
  const pad = (n: number): string => String(n).padStart(2, '0')
  const first = `${String(year).padStart(4, '0')}-${pad(month)}-01`
  const last = addDays(`${month === 12 ? year + 1 : year}-${pad(month === 12 ? 1 : month + 1)}-01`, -1)
  const weeks: MonthWeek[] = []
  let monday = weekDates(first)[0] ?? first
  while (monday <= last) {
    const days = weekDates(monday).map((date) => ({ date, inMonth: date.slice(0, 7) === first.slice(0, 7) }))
    weeks.push({ week: isoWeek(monday).week, days })
    monday = addDays(monday, 7)
  }
  return weeks
}

function dayOfYear(year: number, date: string): number {
  return daysBetween(`${year}-01-01`, date)
}

function yearDays(year: number): number {
  return daysBetween(`${year}-01-01`, `${year + 1}-01-01`)
}

/** Percent of the year's width for a date (0 for dates before the year, 100 after). */
export function yearPercent(year: number, date: string): number {
  const days = yearDays(year)
  return Math.min(100, Math.max(0, (dayOfYear(year, date) / days) * 100))
}

export interface YearSpan {
  id: string
  title: string
  colour: string
  left: number
  width: number
  /** The goal starts before / ends after this year, or has no target date. */
  openStart: boolean
  openEnd: boolean
}

export interface YearMark {
  id: string
  title: string
  date: string
  goal?: string
  left: number
}

export interface YearLayout {
  year: number
  /** Month starts as percent of the width. */
  months: { month: number; left: number }[]
  spans: YearSpan[]
  marks: YearMark[]
  /** Percent, or null when today is outside the year. */
  today: number | null
}

/** Goals as horizontal spans (one row each), milestones as marks, and the today line, for one year. */
export function yearLayout(year: number, goals: Goal[], milestones: Milestone[], today: string): YearLayout {
  const first = `${year}-01-01`
  const end = `${year}-12-31`
  const spans: YearSpan[] = goals
    .filter((g) => g.startDate <= end && (g.targetDate === undefined || g.targetDate >= first))
    .map((g) => {
      const from = g.startDate < first ? first : g.startDate
      const to = g.targetDate === undefined || g.targetDate > end ? end : g.targetDate
      const left = yearPercent(year, from)
      const right = yearPercent(year, addDays(to, 1))
      return {
        id: g.id,
        title: g.title,
        colour: g.colour,
        left,
        width: Math.max(0, right - left),
        openStart: g.startDate < first,
        openEnd: g.targetDate === undefined || g.targetDate > end,
      }
    })
  const marks: YearMark[] = milestones
    .filter((m) => m.date >= first && m.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((m) => {
      const mark: YearMark = { id: m.id, title: m.title, date: m.date, left: yearPercent(year, m.date) }
      if (m.goal !== undefined) mark.goal = m.goal
      return mark
    })
  return {
    year,
    months: Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      left: yearPercent(year, `${year}-${String(i + 1).padStart(2, '0')}-01`),
    })),
    spans,
    marks,
    today: today >= first && today <= end ? yearPercent(year, today) : null,
  }
}

export interface Progress {
  plannedMin: number
  doneMin: number
}

/** Planned vs done minutes per goal id for the days [from, to]; cancelled and skipped blocks are not planned. */
export function goalProgress(blocks: Block[], from: string, to: string): Map<string, Progress> {
  const result = new Map<string, Progress>()
  for (const block of concreteBlocks(blocks, from, to)) {
    if (block.goal === undefined || block.allDay === true || block.status === 'cancelled' || block.status === 'skipped') continue
    const minutes = Math.max(0, (Date.parse(block.end) - Date.parse(block.start)) / 60_000)
    const entry = result.get(block.goal) ?? { plannedMin: 0, doneMin: 0 }
    entry.plannedMin += minutes
    if (block.status === 'done' || block.status === 'auto-done') entry.doneMin += minutes
    result.set(block.goal, entry)
  }
  return result
}

export interface MiniDay {
  date: string
  inMonth: boolean
  today: boolean
  /** Inside the range the calendar shows now. */
  inRange: boolean
  hasBlocks: boolean
}

/** Cells of the side panel's mini month: Monday-first weeks with today, the shown range and block dots. */
export function miniMonth(
  year: number,
  month: number,
  today: string,
  range: { from: string; to: string } | null,
  blockDays: ReadonlySet<string>,
): MiniDay[][] {
  return monthGrid(year, month).map((week) =>
    week.days.map((d) => ({
      date: d.date,
      inMonth: d.inMonth,
      today: d.date === today,
      inRange: range !== null && d.date >= range.from && d.date <= range.to,
      hasBlocks: blockDays.has(d.date),
    })),
  )
}
