/** Plan entities: preview (blocks in the body, not yet in the calendar), apply (FR-ORA-33), discard. */
import { blockSchema, planSchema, type Plan } from '../../shared/types'
import type { EntityFile } from '../../shared/types'
import { overlapsConstraint } from '../../shared/time'
import { isObject, type PlanApplyResult, type PlanBlockDraft, type PlanKind, type PlanPreviewData } from '../../shared/plans'
import { baseFields, stamp, type PlansEnv } from './env'

interface Body {
  blocks: PlanBlockDraft[]
  notes: string[]
}

function readBody(text: string): Body {
  try {
    const json: unknown = JSON.parse(text)
    if (isObject(json) && Array.isArray(json['blocks'])) {
      return { blocks: json['blocks'] as PlanBlockDraft[], notes: Array.isArray(json['notes']) ? (json['notes'] as string[]) : [] }
    }
  } catch {
    // an externally edited body: show nothing rather than guess
  }
  return { blocks: [], notes: [] }
}

export function toView(file: EntityFile<Plan>): PlanPreviewData {
  const f = file.frontmatter
  const body = readBody(file.body)
  return {
    planId: f.id,
    kind: f.kind,
    goalId: f.goalId,
    ...(f.milestoneId ? { milestoneId: f.milestoneId } : {}),
    status: f.status,
    blocks: body.blocks,
    notes: body.notes,
  }
}

async function writePlan(env: PlansEnv, plan: Plan, body: Body, path?: string): Promise<EntityFile<Plan>> {
  return env.store.write<'plan'>({ frontmatter: planSchema.parse({ ...plan, updated: stamp(env) }), body: JSON.stringify(body), ...(path ? { path } : {}) })
}

/** Keeps a new plan as a preview; earlier previews of the same goal and kind are archived (one live preview each). */
export async function savePreview(
  env: PlansEnv,
  input: { kind: PlanKind; goalId: string; milestoneId?: string; blocks: PlanBlockDraft[]; notes: string[] },
): Promise<PlanPreviewData> {
  for (const old of await env.store.list('plan')) {
    const f = old.frontmatter
    if (f.status === 'preview' && f.kind === input.kind && f.goalId === input.goalId) {
      await writePlan(env, { ...f, status: 'archived' }, readBody(old.body), old.path)
    }
  }
  const plan = planSchema.parse({
    ...baseFields(env),
    type: 'plan',
    kind: input.kind,
    goalId: input.goalId,
    ...(input.milestoneId ? { milestoneId: input.milestoneId } : {}),
    createdBlocks: [],
    status: 'preview',
  })
  return toView(await writePlan(env, plan, { blocks: input.blocks, notes: input.notes }))
}

export async function listPlans(env: PlansEnv, status?: Plan['status']): Promise<PlanPreviewData[]> {
  return (await env.store.list('plan')).filter((f) => status === undefined || f.frontmatter.status === status).map(toView)
}

/** Writes the chosen drafts as real blocks (`source: plan`); the rest stay in the preview. Only here does a plan touch the calendar. */
export async function applyPlan(env: PlansEnv, planId: string, draftIds?: string[]): Promise<PlanApplyResult> {
  const file = await env.store.read('plan', planId)
  if (!file) return { ok: false, applied: 0, message: 'That plan is gone.' }
  if (file.frontmatter.status !== 'preview') return { ok: false, applied: 0, message: 'That plan was already handled.' }
  const body = readBody(file.body)
  const chosen = new Set(draftIds ?? body.blocks.map((b) => b.id))
  const constraints = (await env.store.list('constraint')).map((f) => f.frontmatter)
  const created: string[] = []
  const left: PlanBlockDraft[] = []
  let skipped = 0
  for (const draft of body.blocks) {
    if (!chosen.has(draft.id)) {
      left.push(draft)
      continue
    }
    if (overlapsConstraint(draft.start, draft.end, constraints)) {
      skipped++
      continue
    }
    const block = blockSchema.parse({
      ...baseFields(env),
      type: 'block',
      title: draft.title,
      start: draft.start,
      end: draft.end,
      kind: draft.kind,
      outdoor: draft.outdoor,
      source: 'plan',
      status: 'planned',
      ...(draft.goal ? { goal: draft.goal } : {}),
    })
    await env.store.write({ frontmatter: block, body: draft.note ? `${draft.note}\n` : '' })
    created.push(block.id)
  }
  const done = left.length === 0
  await writePlan(env, { ...file.frontmatter, createdBlocks: [...file.frontmatter.createdBlocks, ...created], status: done ? 'applied' : 'preview' }, { blocks: left, notes: body.notes }, file.path)
  const message = `Added ${created.length} block${created.length === 1 ? '' : 's'}${skipped > 0 ? `; ${skipped} fell inside a fixed window and was skipped` : ''}.`
  return { ok: true, applied: created.length, message }
}

/** Discards a preview: nothing was written to the calendar, the plan is kept as archived. */
export async function discardPlan(env: PlansEnv, planId: string): Promise<void> {
  const file = await env.store.read('plan', planId)
  if (!file || file.frontmatter.status !== 'preview') return
  await writePlan(env, { ...file.frontmatter, status: 'archived' }, readBody(file.body), file.path)
}
