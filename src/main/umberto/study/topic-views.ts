/** Topic states and topic material of a course, shared by the subject page, generation, grading and the guide. */
import { viennaDate } from '../../../shared/plans'
import { mistakeLine, mistakePattern, topicStates, type Evidence, type TopicCard } from '../../../shared/umberto'
import { readFileOrNull } from '../../wiring/util'
import { resolveInUni } from '../paths'
import type { TopicView } from '../types'
import type { Brief, Topic } from './brief'
import type { StudyEnv } from './digest'
import { parseDigest } from './digest-format'
import { digestPathFor } from './paths'
import { courseCards, readMistakes, type CardStore } from './practice-store'
import { readEvidence, readSeen } from './records'

export async function topicViews(env: StudyEnv, store: Pick<CardStore, 'list'>, course: string, brief: Brief): Promise<TopicView[]> {
  const seen = await readSeen(env.dataRoot, course)
  const at = env.now().toISOString()
  const derived: Evidence[] = brief.topics
    .filter((t) => t.pages.some((p) => (seen[p.file] ?? []).some((n) => p.pages.includes(n))))
    .map((t) => ({ at, topic: t.id, kind: 'seen', ok: true }))
  const evidence = [...(await readEvidence(env.dataRoot, course)), ...derived]
  const cards: TopicCard[] = (await courseCards(store, course)).map(({ frontmatter: f }) => ({ topics: f.topics ?? [], due: f.due, history: f.history }))
  const ids = brief.topics.map((t) => t.id)
  const states = topicStates(ids, evidence, cards, viennaDate(env.now().getTime()), brief.aliases)
  return brief.topics.map((t) => ({
    ...t,
    state: states[t.id]?.state ?? 'new',
    refresh: states[t.id]?.refresh ?? false,
    cards: cards.filter((c) => c.topics.includes(t.id)).length,
  }))
}

/** Topics that need more attention: failed practice and not yet explained, or due for a refresh. */
export async function weakTopicIds(env: StudyEnv, store: Pick<CardStore, 'list'>, course: string, brief: Brief): Promise<string[]> {
  const views = await topicViews(env, store, course, brief)
  const failed = new Set((await readEvidence(env.dataRoot, course)).filter((e) => !e.ok).map((e) => brief.aliases[e.topic] ?? e.topic))
  return views.filter((v) => v.refresh || (failed.has(v.id) && (v.state === 'new' || v.state === 'seen'))).map((v) => v.id)
}

/** The brief with weak topics and mistake pattern filled in from the records (never written back to brief.md). */
export async function withPractice(env: StudyEnv, store: Pick<CardStore, 'list'>, course: string, brief: Brief): Promise<Brief> {
  const weak = new Set(await weakTopicIds(env, store, course, brief))
  const pattern = mistakePattern((await readMistakes(env.dataRoot, course)).map((m) => m.type))
  return { ...brief, weak: brief.topics.filter((t) => weak.has(t.id)).map((t) => t.title), mistakes: pattern ? mistakeLine(pattern) : '' }
}

/** The digest pages of a topic as text: only the pages the topic lists, per file; PDF text when no digest exists. */
export async function topicMaterial(env: StudyEnv, topic: Topic): Promise<string> {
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
