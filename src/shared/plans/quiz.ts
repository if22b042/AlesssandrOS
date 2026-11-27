/** Quiz generation (FR-UMB-10): parse the model's cards and bind each to a page. Pure. */
import { asNumber, asString, extractJson, isObject } from './json'

export interface QuizDraft {
  page: number
  question: string
  answer: string
  choices?: string[]
}

/**
 * `{"cards":[{"page","question","answer","choices"?}]}`. Multiple choice needs 2-6 distinct options with the
 * answer among them; a page outside the document falls back to the nearest noted page.
 */
export function parseQuizCards(output: string | undefined, pages: { count: number; noted: readonly number[] }, max = 30): QuizDraft[] {
  const json = extractJson(output)
  const list = Array.isArray(json) ? json : isObject(json) && Array.isArray(json['cards']) ? json['cards'] : []
  const out: QuizDraft[] = []
  const seen = new Set<string>()
  for (const item of list as unknown[]) {
    if (out.length >= max) break
    if (!isObject(item)) continue
    const question = asString(item['question'], 400)
    let answer = asString(item['answer'], 600) ?? (typeof item['answer'] === 'number' ? String(item['answer']) : undefined)
    if (question === undefined || answer === undefined || seen.has(question.toLowerCase())) continue
    const rawPage = asNumber(item['page'])
    const page = rawPage !== undefined && Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= pages.count ? rawPage : (pages.noted[0] ?? 1)
    let choices: string[] | undefined
    if (Array.isArray(item['choices'])) {
      const list = [...new Set((item['choices'] as unknown[]).map((c) => asString(c, 200)).filter((c): c is string => c !== undefined))]
      if (list.length >= 2 && list.length <= 6) {
        const index = asNumber(item['answer'])
        if (typeof item['answer'] === 'number' && index !== undefined && Number.isInteger(index) && list[index] !== undefined) answer = list[index]
        const found = list.find((c) => c.toLowerCase() === answer?.toLowerCase())
        if (found !== undefined) {
          answer = found
          choices = list
        }
      }
    }
    seen.add(question.toLowerCase())
    out.push({ page, question, answer, ...(choices ? { choices } : {}) })
  }
  return out
}

/** Course id of a PDF path (`WS2026/algorithms/slides.pdf` -> `WS2026/algorithms`). */
export function courseOfPdf(pdfPath: string): string {
  return pdfPath.split('/').slice(0, 2).join('/')
}

/** Course folder name of a PDF path (`algorithms`). */
export function courseNameOfPdf(pdfPath: string): string {
  return pdfPath.split('/')[1] ?? ''
}

/** True when a milestone or goal title names the course (case-insensitive, whole folder name). */
export function titleMentionsCourse(title: string, courseName: string): boolean {
  const name = courseName.trim().toLowerCase()
  return name.length >= 3 && title.toLowerCase().includes(name)
}
