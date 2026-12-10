/** Pure types of the Umberto IPC contract (no runtime imports; the renderer imports them type-only). */
import type { TopicStateName } from '../../shared/umberto'

export type FileKind = 'pdf' | 'image' | 'text' | 'other'

export interface CourseInfo {
  /** Id relative to `uni/`: `WS2026/algorithms` or `collections/exam-prep`. */
  id: string
  semester: string
  /** Folder name, shown as the course name. */
  name: string
  files: number
  /** Files that arrived or changed since they were last opened. */
  fresh: number
}

export interface SemesterInfo {
  semester: string
  courses: CourseInfo[]
}

export interface CoursesResponse {
  semesters: SemesterInfo[]
  collections: CourseInfo[]
}

export interface UniFile {
  name: string
  /** Path relative to `uni/`, forward slashes. */
  path: string
  kind: FileKind
  size: number
  /** ISO time of the last change. */
  modified: string
  badge: 'new' | 'updated' | null
  /** Moodle took the file down; the local copy is kept. */
  removed: boolean
  fromMoodle: boolean
  notes: number
}

export interface PdfNote {
  id: string
  page: number
  quote?: string
  /** Markdown body. */
  body: string
}

export interface PdfPosition {
  page: number
  zoom?: number
}

/** Study chat (Umberto step 1); the shapes live here so the shared IPC types stay free of Node imports. */
export type Depth = 'quick' | 'normal' | 'deep'

export interface ChatTurn {
  at: string
  role: 'user' | 'assistant'
  text: string
  page?: number
  file?: string
  depth?: Depth
  provider?: string
}

/** Exam info of a course (Umberto step 2): the student's text plus the files they added. */
export interface ExamFile {
  name: string
  /** Path relative to `uni/`, forward slashes. */
  path: string
  kind: FileKind
  /** Marked as an old exam (practice material), not as the rules of this exam. */
  oldExam: boolean
}

export interface ExamInfo {
  text: string
  /** ISO time of the last change; null when nothing was saved yet. */
  updated: string | null
  files: ExamFile[]
}

/** Subject page (Umberto step 2). */
export interface ExamView {
  milestoneId: string
  title: string
  /** `YYYY-MM-DD`. */
  date: string
  daysLeft: number
}

export interface SubjectSummary {
  course: string
  name: string
  semester: string
  exams: ExamView[]
}

export interface TopicView {
  id: string
  title: string
  summary: string
  pages: { file: string; pages: number[] }[]
  state: TopicStateName
  refresh: boolean
}

export interface SubjectView {
  course: string
  name: string
  semester: string
  /** The course belongs to the current semester (exam dates can only be added there). */
  current: boolean
  exams: ExamView[]
  brief: { made: string; connections: string; topics: TopicView[] } | null
  /** `queued`: the lecture is waiting in the digest queue (otherwise a missing digest reads "not read yet"). */
  lectures: { path: string; name: string; digest: 'current' | 'missing' | 'stale' | 'text-only'; queued: boolean }[]
  /** Lectures of this course still queued for a digest. */
  reading: number
  examInfoEmpty: boolean
  sheet: { made: string; markdown: string; provider: string } | null
  /** Some topic is can-explain/exam-ready and not in the stored sheet. */
  sheetCanUpdate: boolean
}
