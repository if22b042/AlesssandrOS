/** Pure helpers of the home screen, the grade position and the review page. */
import type { GradeNeed, GradePosition } from '../../../shared/umberto'

const hours = (n: number): string => String(Math.round(n * 10) / 10)

export const hoursLabel = (done: number, deserved: number): string => `${hours(done)} of ${hours(deserved)} h`

export function needLine(need: GradeNeed): string {
  if (need.state === 'secured') return `Grade ${need.grade} already secured`
  if (need.state === 'out-of-reach') return `Grade ${need.grade} out of reach this time`
  return `Grade ${need.grade} needs ${Math.ceil(need.needed)}% on what is left`
}

/** From the pass grade upwards, stopping at the first one out of reach. */
export function visibleNeeds(position: GradePosition): GradeNeed[] {
  const out: GradeNeed[] = []
  for (const grade of [4, 3, 2, 1] as const) {
    const need = position.needs.find((n) => n.grade === grade)
    if (!need) continue
    out.push(need)
    if (need.state === 'out-of-reach') break
  }
  return out
}

/** One line: the best grade already secured, or else the next one to aim for. */
export function gradeSummary(position: GradePosition): string {
  const needs = visibleNeeds(position)
  const secured = needs.filter((n) => n.state === 'secured').at(-1)
  const next = needs.find((n) => n.state === 'open')
  return [secured, next].flatMap((n) => (n ? [needLine(n)] : [])).join('. ') || (needs[0] ? needLine(needs[0]) : '')
}

export const updatedLabel = (made: string | null): string =>
  made === null ? 'Not made yet' : `Updated ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(made))}`
