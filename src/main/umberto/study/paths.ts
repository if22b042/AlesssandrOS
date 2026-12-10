import { extname } from 'node:path'
import { parseCourseId, UmbertoError } from '../paths'

export type ChatSurface = 'reader' | 'practice' | 'teach'
const SURFACES = new Set<string>(['reader', 'practice', 'teach'])

/** Study folder of a course, relative to `uni/`: `study/<semester>/<course>`. */
export function studyDirFor(courseId: string): string {
  const { semester, name } = parseCourseId(courseId)
  return ['study', semester, name].join('/')
}

/** Splits a PDF path (`<semester>/<course>/<file>.pdf`, relative to `uni/`) into its course and stem. */
function pdfParts(pdfPath: string): { courseId: string; stem: string } {
  const parts = pdfPath.replaceAll('\\', '/').split('/')
  const file = parts.pop() ?? ''
  const stem = file.slice(0, file.length - extname(file).length) || file
  const courseId = parts.join('/')
  parseCourseId(courseId)
  if (stem === '' || stem === '.' || stem === '..') throw new UmbertoError('Invalid course')
  return { courseId, stem }
}

/** `study/<semester>/<course>/digests/<pdf-stem>.md` */
export function digestPathFor(pdfPath: string): string {
  const { courseId, stem } = pdfParts(pdfPath)
  return [studyDirFor(courseId), 'digests', `${stem}.md`].join('/')
}

/** `study/<semester>/<course>/lessons/<pdf-stem>.md` */
export function lessonPathFor(pdfPath: string): string {
  const { courseId, stem } = pdfParts(pdfPath)
  return [studyDirFor(courseId), 'lessons', `${stem}.md`].join('/')
}

/** `study/<semester>/<course>/chats/<surface>.json` */
export function chatPathFor(courseId: string, surface: ChatSurface): string {
  if (!SURFACES.has(surface)) throw new UmbertoError('Invalid chat surface')
  return [studyDirFor(courseId), 'chats', `${surface}.json`].join('/')
}

/** `study/<semester>/<course>/brief.md` */
export function briefPathFor(courseId: string): string {
  return [studyDirFor(courseId), 'brief.md'].join('/')
}

/** `study/<semester>/<course>/evidence.json` */
export function evidencePathFor(courseId: string): string {
  return [studyDirFor(courseId), 'evidence.json'].join('/')
}

/** `study/<semester>/<course>/seen.json` */
export function seenPathFor(courseId: string): string {
  return [studyDirFor(courseId), 'seen.json'].join('/')
}

/** `study/<semester>/<course>/exam-info.md` */
export function examInfoPathFor(courseId: string): string {
  return [studyDirFor(courseId), 'exam-info.md'].join('/')
}

/** `study/<semester>/<course>/exam-info/` (the files the student added) */
export function examFilesDirFor(courseId: string): string {
  return [studyDirFor(courseId), 'exam-info'].join('/')
}

/** `study/<semester>/<course>/topics/<topic-id>.md`; the id is a plain token (letters, digits, `_`, `-`). */
export function topicPathFor(courseId: string, topicId: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(topicId)) throw new UmbertoError('Unknown topic')
  return [studyDirFor(courseId), 'topics', `${topicId}.md`].join('/')
}

export type PracticeKind = 'quiz' | 'mock' | 'teach'
const PRACTICE_DIRS: Record<PracticeKind, string> = { quiz: 'quizzes', mock: 'mocks', teach: 'teach' }

/** `study/<semester>/<course>/practice` */
export function practiceDirFor(courseId: string): string {
  return [studyDirFor(courseId), 'practice'].join('/')
}

/** `study/<semester>/<course>/practice/<quizzes|mocks|teach>` */
export function practiceKindDirFor(courseId: string, kind: PracticeKind): string {
  const dir = typeof kind === 'string' && Object.hasOwn(PRACTICE_DIRS, kind) ? PRACTICE_DIRS[kind] : undefined
  if (dir === undefined) throw new UmbertoError('Invalid practice kind')
  return [practiceDirFor(courseId), dir].join('/')
}

/** `.../practice/<kind dir>/<id>.json`; the id must be a ULID. */
export function practiceRecordPathFor(courseId: string, kind: PracticeKind, id: string): string {
  if (typeof id !== 'string' || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) throw new UmbertoError('Invalid id')
  return [practiceKindDirFor(courseId, kind), `${id}.json`].join('/')
}

/** `study/<semester>/<course>/practice/mistakes.json` */
export function mistakesPathFor(courseId: string): string {
  return [practiceDirFor(courseId), 'mistakes.json'].join('/')
}

/** `study/<semester>/<course>/sheet.md` */
export function sheetPathFor(courseId: string): string {
  return [studyDirFor(courseId), 'sheet.md'].join('/')
}
