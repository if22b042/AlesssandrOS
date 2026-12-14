/** Study time counted by Umberto and the grade setup, per course (Umberto step 4). Tito is never read. */
import { ulid } from 'ulid'
import { z } from 'zod'
import { viennaDate } from '../../../shared/plans'
import { defaultGradeSetup, type ChecklistItem, type GradeSetup, type StudySurface } from '../../../shared/umberto'
import { readFileOrNull } from '../../wiring/util'
import { resolveInUni, UmbertoError } from '../paths'
import { studyDirFor } from './paths'
import { listPractice, readPractice } from './practice-store'
import { serialised, writeKeepingCorrupt } from './records'

const timeSchema = z.object({ version: z.literal(1), days: z.record(z.string(), z.record(z.string(), z.number())) })
type Time = z.infer<typeof timeSchema>

const percent = z.number().min(0).max(100)
export const gradeSetupSchema = z.strictObject({
  components: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(40),
        name: z.string().trim().min(1).max(80),
        weight: percent,
        result: z.strictObject({ percent, status: z.enum(['known', 'guess', 'untold']) }).optional(),
        final: z.boolean().optional(),
      }),
    )
    .max(10),
  thresholds: z
    .array(percent)
    .length(4)
    .refine((t) => t.every((v, i) => i === 0 || v > (t[i - 1] ?? 0)), 'thresholds must increase'),
  ects: z.number().positive().max(60).optional(),
  rev: z.number().int().min(0).optional(),
})

function parse<T>(schema: z.ZodType<T>, raw: string): T | null {
  try {
    const r = schema.safeParse(JSON.parse(raw))
    return r.success ? r.data : null
  } catch {
    return null
  }
}

const pathFor = (dataRoot: string, course: string, name: string): string => resolveInUni(dataRoot, `${studyDirFor(course)}/${name}`)

async function readJson<T>(abs: string, schema: z.ZodType<T>): Promise<T | null> {
  const raw = await readFileOrNull(abs)
  return raw === null ? null : parse(schema, raw)
}

/** Counts at most one minute per course and clock minute, however many study screens report it. */
export function createTimeKeeper(dataRoot: string, now: () => Date) {
  const last = new Map<string, number>()
  return {
    async tick(course: string, surface: StudySurface): Promise<void> {
      const minute = Math.floor(now().getTime() / 60_000)
      if (last.get(course) === minute) return
      last.set(course, minute)
      const abs = pathFor(dataRoot, course, 'time.json')
      await serialised(abs, async () => {
        const time: Time = (await readJson(abs, timeSchema)) ?? { version: 1, days: {} }
        const day = viennaDate(now().getTime())
        const entry = time.days[day] ?? {}
        entry[surface] = (entry[surface] ?? 0) + 1
        time.days[day] = entry
        await writeKeepingCorrupt(abs, `${JSON.stringify(time)}\n`, (raw) => parse(timeSchema, raw) !== null, now())
      })
    },
  }
}

export async function minutesDone(dataRoot: string, course: string): Promise<number> {
  const time = await readJson(pathFor(dataRoot, course, 'time.json'), timeSchema)
  return Object.values(time?.days ?? {})
    .flatMap((d) => Object.values(d))
    .reduce((a, b) => a + b, 0)
}

export async function readGrades(dataRoot: string, course: string): Promise<GradeSetup> {
  return (await readJson<GradeSetup>(pathFor(dataRoot, course, 'grades.json'), gradeSetupSchema as z.ZodType<GradeSetup>)) ?? defaultGradeSetup()
}

export async function saveGrades(dataRoot: string, course: string, setup: GradeSetup, now: Date = new Date()): Promise<GradeSetup> {
  const given = gradeSetupSchema.parse(setup) as GradeSetup
  const abs = pathFor(dataRoot, course, 'grades.json')
  return serialised(abs, async () => {
    const have = (await readJson(abs, gradeSetupSchema))?.rev ?? 0
    if ((given.rev ?? 0) !== have) throw new UmbertoError('The grades were changed in another window. The latest ones are shown now.')
    const checked = { ...given, rev: have + 1 }
    await writeKeepingCorrupt(abs, `${JSON.stringify(checked, null, 2)}\n`, (raw) => parse(gradeSetupSchema, raw) !== null, now)
    return checked
  })
}

const checklistSchema = z.object({ version: z.literal(1), items: z.array(z.strictObject({ id: z.string().min(1).max(40), text: z.string().min(1).max(200), done: z.boolean() })).max(200) })

export const readChecklist = async (dataRoot: string, course: string): Promise<ChecklistItem[]> => (await readJson(pathFor(dataRoot, course, 'checklist.json'), checklistSchema))?.items ?? []

export type ChecklistOp = { kind: 'add'; text: string } | { kind: 'toggle' | 'remove'; id: string }

/** Applied under the file lock to the latest list, so edits from two windows add up instead of overwriting. */
export async function editChecklist(dataRoot: string, course: string, op: ChecklistOp, now: Date = new Date()): Promise<ChecklistItem[]> {
  const abs = pathFor(dataRoot, course, 'checklist.json')
  return serialised(abs, async () => {
    let items = await readChecklist(dataRoot, course)
    if (op.kind === 'add') {
      if (items.length >= 200) throw new UmbertoError('The checklist is full')
      items = [...items, { id: ulid(), text: op.text.trim().slice(0, 200), done: false }]
    } else if (op.kind === 'remove') items = items.filter((i) => i.id !== op.id)
    else items = items.map((i) => (i.id === op.id ? { ...i, done: !i.done } : i))
    await writeKeepingCorrupt(abs, `${JSON.stringify({ version: 1, items }, null, 2)}\n`, (raw) => parse(checklistSchema, raw) !== null, now)
    return items
  })
}

/** Percentages of the graded mocks, oldest first. */
export async function mockPercents(dataRoot: string, course: string): Promise<{ made: string; grade: number; percent: number }[]> {
  const out: { made: string; grade: number; percent: number }[] = []
  for (const m of await listPractice(dataRoot, course, 'mock')) {
    const rec = await readPractice(dataRoot, course, 'mock', m.id)
    if (rec?.result) out.push({ made: rec.made, grade: rec.result.grade, percent: rec.result.percent })
  }
  return out.reverse()
}
