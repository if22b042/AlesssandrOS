/** Umberto subject page channels: overview, subject, topic explanation, cheat sheet, exam date (step 2). */
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { ulid } from 'ulid'
import { z } from 'zod'
import { daysBetween, viennaDate } from '../../../shared/plans'
import { CHANNELS } from '../../../shared/ipc/channels'
import { topicStates, type Evidence, type TopicState } from '../../../shared/umberto'
import type { AiInputPart } from '../../ai/AiLayer'
import type { DataStore } from '../../data/DataStore'
import { parseFile, serializeFile } from '../../data/frontmatter'
import { semesterOf } from '../../moodle/sync'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from '../../wiring/util'
import { readManifest } from '../courses'
import { isFolderName, parseCourseId, resolveInUni, UmbertoError, uniRoot } from '../paths'
import type { ExamView, SubjectSummary, SubjectView, TopicView } from '../types'
import { readBrief, serializeBrief, type Brief, type Topic } from './brief'
import { capText } from './context'
import { digestStatus, type DigestQueue, type DigestStatus, type StudyEnv } from './digest'
import { parseDigest } from './digest-format'
import { digestPathFor, sheetPathFor, topicPathFor } from './paths'
import { readEvidence, readExamInfo, readExamText, readSeen } from './records'
import { SHEET_INSTRUCTION, TOPIC_INSTRUCTION } from './prompts'
import { coursePdfs } from './service'

const courseSchema = z.strictObject({ course: z.string().min(1).max(200) })
const topicSchema = z.strictObject({ course: z.string().min(1).max(200), topic: z.string().min(1).max(200), regenerate: z.boolean().optional() })
const examAddSchema = z.strictObject({ course: z.string().min(1).max(200), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })

export interface SubjectDeps {
  handle: Handle
  env: StudyEnv
  queue: DigestQueue
  store: Pick<DataStore, 'list' | 'write'>
  device: string
  now?: () => Date
}

const CALM_FAIL = 'Umberto could not write this right now'
const READY = new Set<TopicState['state']>(['can-explain', 'exam-ready'])

export function registerSubject(deps: SubjectDeps): void {
  const { handle, env, queue, store, device } = deps
  const now = deps.now ?? env.now
  const today = (): string => viennaDate(now().getTime())
  /** Concurrent requests for the same file share one AI call. */
  const inflight = new Map<string, Promise<{ markdown: string; made: string; provider: string }>>()

  const examsOf = async (course: string): Promise<ExamView[]> => {
    const name = course.split('/')[1] ?? ''
    let all: Awaited<ReturnType<StudyEnv['exams']>>
    try {
      all = await env.exams()
    } catch {
      return []
    }
    const t = today()
    return all
      .filter((e) => e.date >= t && (e.course.toLowerCase() === course.toLowerCase() || e.course.toLowerCase() === name.toLowerCase()))
      .map((e) => ({ milestoneId: e.milestoneId ?? '', title: e.title ?? '', date: e.date, daysLeft: daysBetween(t, e.date) }))
      .sort((a, b) => a.date.localeCompare(b.date))
  }

  /** The digest pages of a topic as text: only the pages the topic lists, per file; page text from the PDF when no digest exists. */
  async function topicMaterial(topic: Topic): Promise<string> {
    const blocks: string[] = []
    for (const { file, pages } of topic.pages) {
      let digest = null
      try {
        const raw = await readFileOrNull(resolveInUni(env.dataRoot, digestPathFor(file)))
        digest = raw === null ? null : parseDigest(raw)
      } catch {
        /* invalid file name in the brief: no digest */
      }
      const lines: string[] = []
      if (digest) {
        for (const p of digest.items.filter((i) => pages.includes(i.page))) {
          lines.push(`Page ${p.page}:\n${p.text}${p.formulas.length > 0 ? `\nFormulas: ${p.formulas.join('; ')}` : ''}${p.figures.length > 0 ? `\nFigures: ${p.figures.join('; ')}` : ''}`)
        }
      } else {
        try {
          const got = await env.pdfText(file, pages)
          for (const n of [...got.texts.keys()].sort((a, b) => a - b)) lines.push(`Page ${n}:\n${got.texts.get(n) ?? ''}`)
        } catch {
          /* no text: the topic is explained from the brief alone */
        }
      }
      if (lines.length > 0) blocks.push(`File ${file}:\n\n${lines.join('\n\n')}`)
    }
    return blocks.join('\n\n')
  }

  async function topicViews(course: string, brief: Brief): Promise<TopicView[]> {
    const seen = await readSeen(env.dataRoot, course)
    const at = now().toISOString()
    const derived: Evidence[] = brief.topics
      .filter((t) => t.pages.some((p) => (seen[p.file] ?? []).some((n) => p.pages.includes(n))))
      .map((t) => ({ at, topic: t.id, kind: 'seen', ok: true }))
    const evidence = [...(await readEvidence(env.dataRoot, course)), ...derived]
    const states = topicStates(
      brief.topics.map((t) => t.id),
      evidence,
      [],
      today(),
      brief.aliases,
    )
    return brief.topics.map((t) => ({ ...t, state: states[t.id]?.state ?? 'new', refresh: states[t.id]?.refresh ?? false }))
  }

  async function readStored(path: string): Promise<{ file: ReturnType<typeof parseFile> } | null> {
    const raw = await readFileOrNull(path)
    if (raw === null) return null
    try {
      return { file: parseFile(raw) }
    } catch {
      return null
    }
  }

  async function readSheet(course: string): Promise<{ made: string; markdown: string; provider: string; topics: string[] } | null> {
    const stored = await readStored(resolveInUni(env.dataRoot, sheetPathFor(course)))
    if (!stored) return null
    const { made, provider, topics } = stored.file.data
    if (typeof made !== 'string' || typeof provider !== 'string') return null
    return { made, provider, markdown: stored.file.body.trim(), topics: Array.isArray(topics) ? topics.filter((x): x is string => typeof x === 'string') : [] }
  }

  async function aiMarkdown(task: 'umberto-topic' | 'umberto-sheet', input: AiInputPart[]): Promise<{ markdown: string; provider: string }> {
    let res
    try {
      res = await env.ai.run({ task, input, retry: false })
    } catch {
      throw new UmbertoError(CALM_FAIL)
    }
    const markdown = res.output?.trim() ?? ''
    if (!res.ok || markdown === '') throw new UmbertoError(CALM_FAIL)
    return { markdown, provider: res.provider }
  }

  function once(key: string, make: () => Promise<{ markdown: string; made: string; provider: string }>): Promise<{ markdown: string; made: string; provider: string }> {
    const running = inflight.get(key)
    if (running) return running
    const p = make().finally(() => inflight.delete(key))
    inflight.set(key, p)
    return p
  }

  handle(CHANNELS.umberto.subjects, async (): Promise<SubjectSummary[]> => {
    const semester = semesterOf(now())
    let names: string[] = []
    try {
      names = (await readdir(join(uniRoot(env.dataRoot), semester), { withFileTypes: true })).filter((e) => e.isDirectory() && isFolderName(e.name)).map((e) => e.name)
    } catch {
      /* no folder for this semester yet */
    }
    const list: SubjectSummary[] = []
    for (const name of names) {
      const course = `${semester}/${name}`
      list.push({ course, name, semester, exams: await examsOf(course) })
    }
    return list.sort((a, b) => {
      const da = a.exams[0]?.date ?? '9999-12-31'
      const db = b.exams[0]?.date ?? '9999-12-31'
      return da.localeCompare(db) || a.name.localeCompare(b.name)
    })
  })

  handle(CHANNELS.umberto.subject, async (payload): Promise<SubjectView> => {
    const { course } = parsePayload(CHANNELS.umberto.subject, courseSchema, payload)
    const { semester, name } = parseCourseId(course)
    const brief = await readBrief(env.dataRoot, course)
    const topics = brief ? await topicViews(course, brief) : []
    const lectures: SubjectView['lectures'] = []
    const manifest = await readManifest(join(uniRoot(env.dataRoot), semester, name))
    const pending = new Set(queue.pending().map((p) => p.replaceAll('\\', '/')))
    for (const path of await coursePdfs(env, course)) {
      if (manifest.get(path.split('/').pop() ?? path)?.removed === true) continue
      let digest: DigestStatus = 'missing'
      try {
        digest = await digestStatus(env, path)
      } catch {
        /* unreadable file: counts as not digested */
      }
      lectures.push({ path, name: path.split('/').pop() ?? path, digest, queued: pending.has(path) })
    }
    const info = await readExamInfo(env.dataRoot, course)
    const sheet = await readSheet(course)
    const covered = new Set(sheet?.topics ?? [])
    return {
      course,
      name,
      semester,
      current: semester === semesterOf(now()),
      exams: await examsOf(course),
      brief: brief ? { made: brief.made, connections: brief.connections, topics } : null,
      lectures,
      reading: queue.pending().filter((p) => p.replaceAll('\\', '/').startsWith(`${course}/`)).length,
      examInfoEmpty: info.text.trim() === '' && info.files.length === 0,
      sheet: sheet ? { made: sheet.made, markdown: sheet.markdown, provider: sheet.provider } : null,
      sheetCanUpdate: topics.some((t) => READY.has(t.state) && !covered.has(t.id)),
    }
  })

  handle(CHANNELS.umberto.topic, async (payload) => {
    const input = parsePayload(CHANNELS.umberto.topic, topicSchema, payload)
    parseCourseId(input.course)
    const brief = await readBrief(env.dataRoot, input.course)
    const topic = brief?.topics.find((t) => t.id === input.topic)
    if (!brief || !topic) throw new UmbertoError('Unknown topic')
    const target = resolveInUni(env.dataRoot, topicPathFor(input.course, topic.id))
    // Redone only when the topic or its source pages change: its pages, title and summary, and the digest hashes of its files.
    const hashes: Record<string, string | null> = {}
    for (const { file } of topic.pages) {
      try {
        const raw = await readFileOrNull(resolveInUni(env.dataRoot, digestPathFor(file)))
        hashes[file] = raw === null ? null : (parseDigest(raw)?.hash ?? null)
      } catch {
        hashes[file] = null
      }
    }
    const key = JSON.stringify({ pages: topic.pages, title: topic.title, summary: topic.summary, hashes })
    if (input.regenerate !== true) {
      const stored = await readStored(target)
      const d = stored?.file.data
      // An answer made by the backup model is redone once Claude is back.
      const stale = d?.provider === 'opencode' && !env.fallbackActive()
      if (stored && d && !stale && d.key === key && typeof d.made === 'string' && typeof d.provider === 'string') return { markdown: stored.file.body.trim(), made: d.made, provider: d.provider }
    }
    return once(target, async () => {
      const exam = await readExamText(env.dataRoot, input.course)
      const parts: AiInputPart[] = [
        { source: 'instruction', text: TOPIC_INSTRUCTION },
        { source: 'course-material', text: `Topic: ${topic.title}\n${topic.summary}\n\nSubject brief:\n${serializeBrief({ ...brief, topics: [topic], examInfo: '' })}` },
        { source: 'course-material', text: capText(await topicMaterial(topic)) },
      ]
      if (exam !== null && exam.trim() !== '') parts.push({ source: 'uni-study', text: `Exam info:\n\n${capText(exam, 20_000)}` })
      const { markdown, provider } = await aiMarkdown('umberto-topic', parts)
      const made = now().toISOString()
      await writeFileAtomic(target, serializeFile({ made, provider, key }, `${markdown}\n`))
      return { markdown, made, provider }
    })
  })

  handle(CHANNELS.umberto.sheet, async (payload) => {
    const { course } = parsePayload(CHANNELS.umberto.sheet, courseSchema, payload)
    parseCourseId(course)
    const brief = await readBrief(env.dataRoot, course)
    const ready = brief ? (await topicViews(course, brief)).filter((t) => READY.has(t.state)) : []
    if (ready.length === 0) throw new UmbertoError('No topic can be explained yet')
    const target = resolveInUni(env.dataRoot, sheetPathFor(course))
    return once(target, async () => {
      const blocks: string[] = []
      for (const t of ready) blocks.push(`## ${t.title}\n${t.summary}\n\n${await topicMaterial(t)}`)
      const parts: AiInputPart[] = [
        { source: 'instruction', text: SHEET_INSTRUCTION },
        { source: 'course-material', text: capText(blocks.join('\n\n')) },
      ]
      const { markdown, provider } = await aiMarkdown('umberto-sheet', parts)
      const made = now().toISOString()
      await writeFileAtomic(target, serializeFile({ made, provider, topics: ready.map((t) => t.id) }, `${markdown}\n`))
      return { made, markdown, provider }
    })
  })

  handle(CHANNELS.umberto.examAdd, async (payload): Promise<ExamView> => {
    const { course, date } = parsePayload(CHANNELS.umberto.examAdd, examAddSchema, payload)
    const { semester, name, collection } = parseCourseId(course)
    if (collection) throw new UmbertoError('Invalid course')
    if (semester !== semesterOf(now())) throw new UmbertoError("Exam dates can be added for this semester's subjects")
    const valid = new Date(`${date}T00:00:00Z`)
    if (Number.isNaN(valid.getTime()) || valid.toISOString().slice(0, 10) !== date) throw new UmbertoError('Invalid date')
    const t = today()
    if (date < t) throw new UmbertoError('The exam date must be today or later')
    const isDir = await stat(join(uniRoot(env.dataRoot), semester, name)).then((s) => s.isDirectory(), () => false)
    if (!isDir) throw new UmbertoError('Invalid course')
    const title = `${name} exam`
    const existing = (await store.list('milestone')).find((m) => m.frontmatter.date === date && m.frontmatter.title.toLowerCase() === title.toLowerCase())
    if (existing) return { milestoneId: existing.frontmatter.id, title: existing.frontmatter.title, date, daysLeft: daysBetween(t, date) }
    const at = now().toISOString()
    const id = ulid()
    await store.write({ frontmatter: { id, type: 'milestone', created: at, updated: at, device, title, date }, body: '' })
    return { milestoneId: id, title, date, daysLeft: daysBetween(t, date) }
  })
}
