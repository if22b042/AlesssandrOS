/** Production `StudyEnv`: real PDF text, exam dates from Orazio milestones, whole-file splitting until a PDF library is approved. */
import { readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { courseNameOfPdf, titleMentionsCourse, viennaDate } from '../../../shared/plans'
import type { AiLayer } from '../../ai/AiLayer'
import type { DataStore } from '../../data/DataStore'
import { semesterOf } from '../../moodle/sync'
import { readPdfText } from '../../plans/pdfText'
import { isFolderName, uniRoot } from '../paths'
import { wholeFileSplitter, type StudyEnv } from './digest'

export interface StudyEnvDeps {
  dataRoot: string
  store: Pick<DataStore, 'list'>
  ai: Pick<AiLayer, 'run'>
  fallbackActive: () => boolean
  now?: () => Date
}

export function createStudyEnv(deps: StudyEnvDeps): StudyEnv {
  const { dataRoot, store } = deps
  const now = deps.now ?? ((): Date => new Date())
  const pdfText: StudyEnv['pdfText'] = (pdfPath, pages) => readPdfText(dataRoot, pdfPath, pages)

  /** Milestones of the current semester's courses, matched like the quiz exams (course name in the milestone or goal title). */
  async function exams(): Promise<{ course: string; date: string; milestoneId: string; title: string }[]> {
    const semester = semesterOf(now())
    let names: string[]
    try {
      names = (await readdir(join(uniRoot(dataRoot), semester), { withFileTypes: true })).filter((e) => e.isDirectory() && isFolderName(e.name)).map((e) => e.name)
    } catch {
      return []
    }
    const [milestones, goals] = await Promise.all([store.list('milestone'), store.list('goal')])
    const today = viennaDate(now().getTime())
    const out: { course: string; date: string; milestoneId: string; title: string }[] = []
    for (const { frontmatter: m } of milestones) {
      if (m.date < today) continue
      const goalTitle = goals.find((g) => g.frontmatter.id === m.goal)?.frontmatter.title ?? ''
      for (const name of names) {
        const course = courseNameOfPdf(`${semester}/${name}/x`)
        // `titleMentionsCourse` needs 3+ characters; the milestone "Add exam date" writes (`<name> exam`) also matches for shorter names.
        const own = m.title.trim().toLowerCase() === `${course.trim()} exam`.toLowerCase()
        if (own || titleMentionsCourse(m.title, course) || titleMentionsCourse(goalTitle, course)) out.push({ course: `${semester}/${name}`, date: m.date, milestoneId: m.id, title: m.title })
      }
    }
    return out
  }

  return {
    dataRoot,
    ai: deps.ai,
    now,
    pdfText,
    exams,
    fallbackActive: deps.fallbackActive,
    // The splitter needs the page count of the file at hand, so it is built per call.
    async splitPdf(absPath, from, to) {
      const rel = relative(uniRoot(dataRoot), absPath).replaceAll('\\', '/')
      const { count } = await pdfText(rel, [])
      return wholeFileSplitter(count)(absPath, from, to)
    },
  }
}
