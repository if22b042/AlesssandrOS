/** Grading criteria written as free text on a Moodle course page: Claude reads them, code checks what comes back. */
import { z } from 'zod'
import { extractJson } from '../../shared/plans/json'
import type { AiLayer } from '../ai/AiLayer'
import type { GradebookPart } from './web'

const MAX_CHARS = 20_000

const INSTRUCTION =
  'Below is the text of a university course page. Find how the final course grade is composed (for example midterm 40%, final exam 60%). ' +
  'Answer with JSON only: {"parts":[{"name":"Midterm","weight":40}]}, weight in percent of the course grade. ' +
  'Use only what the text states. If it does not state a grade composition, answer {"parts":[]}.'

const answer = z.object({ parts: z.array(z.object({ name: z.string().trim().min(1), weight: z.number() })) })

/** The visible text of the main part of a Moodle page, capped. */
export function pageText(html: string): string {
  const body = html
    .replace(/<(script|style|nav|header|footer)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h\d)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
  return body.slice(0, MAX_CHARS)
}

export async function extractCriteria(ai: Pick<AiLayer, 'run'>, courseText: string): Promise<GradebookPart[]> {
  if (courseText.trim() === '') return []
  const res = await ai.run({
    task: 'umberto-grade',
    retry: false,
    input: [
      { source: 'instruction', text: INSTRUCTION },
      { source: 'course-material', text: courseText },
    ],
  })
  if (!res.ok) throw new Error('Claude could not read the course page right now')
  const parsed = answer.safeParse(extractJson(res.output))
  if (!parsed.success) return []
  return parsed.data.parts
    .filter((p) => p.weight >= 0 && p.weight <= 100)
    .slice(0, 10)
    .map((p) => ({ name: p.name.slice(0, 80), weight: Math.round(p.weight * 100) / 100, percent: null }))
}
