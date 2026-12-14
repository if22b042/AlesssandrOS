/** Umberto step 4 channels: study time, grades, the guide, the review page and what the home screen shows. */
import { z } from 'zod'
import { CHANNELS } from '../../../shared/ipc/channels'
import { viennaDate } from '../../../shared/plans'
import { gradePosition, type GradeSetup } from '../../../shared/umberto'
import { parsePayload, type Handle } from '../../wiring/util'
import { parseCourseId, uniRoot } from '../paths'
import { StateStore } from '../store'
import type { GradesView, HomeView } from '../types'
import type { StudyEnv } from './digest'
import type { CardStore } from './practice-store'
import type { createGuide } from './study-guide'
import { createTimeKeeper, editChecklist, gradeSetupSchema, readChecklist, mockPercents, readGrades, saveGrades } from './study-records'

const course = z.string().min(1).max(200)
const S = {
  tick: z.strictObject({ course, surface: z.enum(['reader', 'practice', 'quiz', 'mock', 'teach', 'review']) }),
  course: z.strictObject({ course }),
  save: z.strictObject({ course, setup: gradeSetupSchema }),
  edit: z.strictObject({
    course,
    op: z.union([z.strictObject({ kind: z.literal('add'), text: z.string().trim().min(1).max(200) }), z.strictObject({ kind: z.enum(['toggle', 'remove']), id: z.string().min(1).max(40) })]),
  }),
  review: z.strictObject({ course, milestoneId: z.string().min(1).max(64) }),
}

export interface GuideDeps {
  handle: Handle
  env: StudyEnv
  store: Pick<CardStore, 'list'>
  guide: ReturnType<typeof createGuide>
}

export function registerGuide({ handle, env, store, guide }: GuideDeps): void {
  const time = createTimeKeeper(env.dataRoot, env.now)
  const C = CHANNELS.umberto

  function read<T extends { course: string }>(channel: string, schema: z.ZodType<T>, payload: unknown): T {
    const input = parsePayload(channel, schema, payload)
    parseCourseId(input.course)
    return input
  }
  const view = async (id: string, setup: GradeSetup): Promise<GradesView> => ({
    setup,
    position: gradePosition(setup, (await mockPercents(env.dataRoot, id)).map((m) => m.percent)),
  })

  handle(C.studyTick, async (p) => {
    const i = read(C.studyTick, S.tick, p)
    await time.tick(i.course, i.surface)
  })
  handle(C.grades, async (p) => {
    const i = read(C.grades, S.course, p)
    return view(i.course, await readGrades(env.dataRoot, i.course))
  })
  handle(C.gradesSave, async (p) => {
    const i = read(C.gradesSave, S.save, p)
    return view(i.course, await saveGrades(env.dataRoot, i.course, i.setup as GradeSetup, env.now()))
  })
  handle(C.checklist, async (p) => readChecklist(env.dataRoot, read(C.checklist, S.course, p).course))
  handle(C.checklistEdit, async (p) => {
    const i = read(C.checklistEdit, S.edit, p)
    return editChecklist(env.dataRoot, i.course, i.op, env.now())
  })
  handle(C.guide, () => guide.get())
  handle(C.guideRefresh, () => guide.refresh())
  handle(C.review, (p) => {
    const i = read(C.review, S.review, p)
    return guide.review(i.course, i.milestoneId)
  })
  handle(C.home, async (): Promise<HomeView> => {
    const last = (await new StateStore(uniRoot(env.dataRoot)).read()).lastOpened
    const today = viennaDate(env.now().getTime())
    const cards = await store.list('quiz-card')
    return {
      continue: last ? { path: last.path, name: last.path.split('/').pop() ?? last.path, page: last.page } : null,
      due: cards.filter((c) => c.frontmatter.due <= today).length,
    }
  })
}
