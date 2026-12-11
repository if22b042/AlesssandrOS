import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiRequest } from '../../../../src/main/ai/AiLayer'
import { applyTopicMap, createBriefUpdater, parseBrief, readBrief, serializeBrief, updateBrief, type Brief, type Topic } from '../../../../src/main/umberto/study/brief'
import type { StudyEnv } from '../../../../src/main/umberto/study/digest'
import { serializeDigest } from '../../../../src/main/umberto/study/digest-format'
import { briefPathFor, digestPathFor, examInfoPathFor } from '../../../../src/main/umberto/study/paths'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'brief-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const COURSE = 'WS2026/maths'
const t = (id: string, title = id, pages: Topic['pages'] = []): Topic => ({ id, title, summary: `about ${title}`, pages })
const briefAbs = (): string => join(root, 'uni', ...briefPathFor(COURSE).split('/'))

async function writeDigest(pdf: string, topics: string[][]): Promise<void> {
  const abs = join(root, 'uni', ...digestPathFor(pdf).split('/'))
  await mkdir(join(abs, '..'), { recursive: true })
  const items = topics.map((tp, i) => ({ page: i + 1, text: 'SECRET PAGE TEXT', formulas: ['x'], figures: [], topics: tp }))
  await writeFile(abs, serializeDigest({ source: pdf, hash: 'h', pages: items.length, mode: 'visual', made: 'm', items }))
}

function env(answer: string | null, over: Partial<StudyEnv> = {}): { e: StudyEnv; calls: AiRequest[] } {
  const calls: AiRequest[] = []
  const e: StudyEnv = {
    dataRoot: root,
    ai: {
      async run(req) {
        calls.push(req)
        return answer === null ? { ok: false, provider: 'claude', error: 'x', durationMs: 1 } : { ok: true, provider: 'claude', output: answer, durationMs: 1 }
      },
    },
    now: () => new Date('2026-12-10T10:00:00Z'),
    pdfText: async () => ({ count: 1, texts: new Map() }),
    exams: async () => [],
    splitPdf: async (abs) => ({ absPath: abs, cleanup: async () => {} }),
    fallbackActive: () => false,
    ...over,
  }
  return { e, calls }
}

describe('applyTopicMap', () => {
  const old = [t('t_aaaaaaaa'), t('t_bbbbbbbb'), t('t_cccccccc')]
  const mk = (x: Partial<Parameters<typeof applyTopicMap>[1][number]> & { title: string }) => ({ summary: 's', pages: [], ...x })

  it('keeps ids and updates content', () => {
    const out = applyTopicMap(old, [mk({ id: 't_bbbbbbbb', title: 'B2' })]).topics
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ id: 't_bbbbbbbb', title: 'B2' })
  })
  it('gives new topics a fresh t_ id of 8 lowercase alphanumerics', () => {
    const out = applyTopicMap(old, [mk({ title: 'new' }), mk({ title: 'new2' })]).topics
    expect(out[0]?.id).toMatch(/^t_[a-z0-9]{8}$/)
    expect(out[1]?.id).toMatch(/^t_[a-z0-9]{8}$/)
    expect(out[0]?.id).not.toBe(out[1]?.id)
  })
  it('a split topic: first part keeps the old id, the rest are new', () => {
    const out = applyTopicMap(old, [mk({ id: 't_aaaaaaaa', title: 'A1' }), mk({ id: 't_aaaaaaaa', title: 'A2' })]).topics
    expect(out[0]?.id).toBe('t_aaaaaaaa')
    expect(out[1]?.id).toMatch(/^t_[a-z0-9]{8}$/)
    expect(out[1]?.id).not.toBe('t_aaaaaaaa')
  })
  it('a merged topic takes the first from id', () => {
    const out = applyTopicMap(old, [mk({ from: ['t_bbbbbbbb', 't_cccccccc'], title: 'BC' })]).topics
    expect(out[0]?.id).toBe('t_bbbbbbbb')
  })
  it('a merge reports the vanished id as merged into the survivor', () => {
    const r = applyTopicMap(old.slice(0, 2), [{ from: ['t_aaaaaaaa', 't_bbbbbbbb'], title: 'AB', summary: 's', pages: [] }])
    expect(r.topics[0]?.id).toBe('t_aaaaaaaa')
    expect(r.merged).toEqual({ t_bbbbbbbb: 't_aaaaaaaa' })
  })
  it('an item that keeps its own id and lists others in from absorbs them', () => {
    const r = applyTopicMap(old, [{ id: 't_cccccccc', from: ['t_aaaaaaaa', 't_cccccccc'], title: 'C', summary: 's', pages: [] }, { id: 't_bbbbbbbb', title: 'B', summary: 's', pages: [] }])
    expect(r.merged).toEqual({ t_aaaaaaaa: 't_cccccccc' })
  })
  it('an old id claimed by another item is not aliased, and a vanished id without from is not aliased', () => {
    const r = applyTopicMap(old, [{ id: 't_aaaaaaaa', from: ['t_bbbbbbbb'], title: 'A', summary: 's', pages: [] }, { id: 't_bbbbbbbb', title: 'B', summary: 's', pages: [] }])
    expect(r.merged).toEqual({})
    expect(applyTopicMap(old, [{ id: 't_aaaaaaaa', title: 'A', summary: 's', pages: [] }]).merged).toEqual({})
  })
  it('an unknown id counts as new', () => {
    expect(applyTopicMap(old, [mk({ id: 't_zzzzzzzz', title: 'x' })]).topics[0]?.id).not.toBe('t_zzzzzzzz')
  })
})

describe('updateBrief', () => {
  it('sends topics (not page text) in one umberto-brief call and stores brief.md', async () => {
    await writeDigest('WS2026/maths/l1.pdf', [['limits', 'epsilon-delta'], ['continuity']])
    await writeDigest('WS2026/maths/l2.pdf', [['derivatives']])
    await writeDigest('WS2026/other/x.pdf', [['unrelated']])
    const { e, calls } = env(
      JSON.stringify([
        { title: 'Limits', summary: 'sum', pages: [{ file: 'WS2026/maths/l1.pdf', pages: [1, 2] }] },
        { title: 'Derivatives', summary: 'd', pages: [{ file: 'WS2026/maths/l2.pdf', pages: [1] }] },
      ]),
      { exams: async () => [{ course: 'maths', date: '2027-02-01' }, { course: 'WS2026/maths', date: '2027-01-15' }, { course: 'maths', date: '2026-01-01' }] },
    )
    const brief = await updateBrief(e, COURSE)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.task).toBe('umberto-brief')
    const sent = calls[0]?.input.map((p) => p.text).join('\n') ?? ''
    expect(sent).toContain('limits')
    expect(sent).toContain('derivatives')
    expect(sent).toContain('l1.pdf')
    expect(sent).not.toContain('SECRET PAGE TEXT')
    expect(sent).not.toContain('unrelated')
    expect(brief.topics.map((x) => x.title)).toEqual(['Limits', 'Derivatives'])
    expect(brief.exam).toBe('2027-01-15')
    expect(brief.made).toBe('2026-12-10T10:00:00.000Z')
    const raw = await readFile(briefAbs(), 'utf8')
    expect(raw.startsWith('---\n')).toBe(true)
    expect(await readBrief(root, COURSE)).toEqual(brief)
  })

  it('keeps ids on the second run and leaves weak, mistakes, connections and examInfo unchanged', async () => {
    await writeDigest('WS2026/maths/l1.pdf', [['limits']])
    const b1 = await updateBrief(env(JSON.stringify([{ title: 'Limits', summary: 's', pages: [] }])).e, COURSE)
    const stored: Brief = { ...b1, weak: ['limits'], mistakes: 'sign errors', connections: 'c', examInfo: 'open book' }
    await writeFile(briefAbs(), serializeBrief(stored))
    const second = env(JSON.stringify([{ id: b1.topics[0]?.id, title: 'Limits (rev)', summary: 's2', pages: [] }, { title: 'Extra', summary: 'e', pages: [] }]))
    const b2 = await updateBrief(second.e, COURSE)
    expect(second.calls[0]?.input.map((p) => p.text).join('\n')).toContain(b1.topics[0]?.id)
    expect(b2.topics[0]?.id).toBe(b1.topics[0]?.id)
    expect(b2.topics).toHaveLength(2)
    expect(b2.weak).toEqual(['limits'])
    expect(b2.mistakes).toBe('sign errors')
    expect(b2.connections).toBe('c')
    expect(b2.examInfo).toBe('open book')
  })

  it('keeps old aliases and adds the new merges; parseBrief of a step-1 brief has aliases {}', async () => {
    await writeDigest('WS2026/maths/l1.pdf', [['limits']])
    const b1 = await updateBrief(env(JSON.stringify([{ title: 'Limits', summary: 's', pages: [] }, { title: 'Series', summary: 's', pages: [] }])).e, COURSE)
    const [a, b] = b1.topics.map((x) => x.id)
    await writeFile(briefAbs(), serializeBrief({ ...b1, aliases: { t_old00001: a ?? '' } }))
    const b2 = await updateBrief(env(JSON.stringify([{ from: [a, b], title: 'Both', summary: 's', pages: [] }])).e, COURSE)
    expect(b2.topics[0]?.id).toBe(a)
    expect(b2.aliases).toEqual({ t_old00001: a, [b ?? '']: a })
    expect((await readBrief(root, COURSE))?.aliases).toEqual(b2.aliases)
    const legacy = serializeBrief(b1).replace(/\n {2}"aliases": \{\},/, '')
    expect(legacy).not.toContain('aliases')
    expect(parseBrief(legacy)?.aliases).toEqual({})
  })

  it('copies the text of exam-info.md into examInfo on every update, without writing exam-info.md', async () => {
    await writeDigest('WS2026/maths/l1.pdf', [['limits']])
    const infoAbs = join(root, 'uni', ...examInfoPathFor(COURSE).split('/'))
    await mkdir(join(infoAbs, '..'), { recursive: true })
    const info = '---\nupdated: 2026-12-10T09:00:00.000Z\noldExam: []\n---\nclosed book, 90 minutes'
    await writeFile(infoAbs, info)
    const b = await updateBrief(env(JSON.stringify([{ title: 'Limits', summary: 's', pages: [] }])).e, COURSE)
    expect(b.examInfo).toBe('closed book, 90 minutes')
    expect(await readFile(infoAbs, 'utf8')).toBe(info)
  })

  it('parses a fenced answer with prose and drops invalid items', async () => {
    await writeDigest('WS2026/maths/l1.pdf', [['limits']])
    const { e } = env('Here you go:\n```json\n[{"title":"Ok","summary":"s","pages":[]},{"nope":1},{"title":"","summary":"x","pages":[]}]\n```')
    const b = await updateBrief(e, COURSE)
    expect(b.topics.map((x) => x.title)).toEqual(['Ok'])
  })

  it('keeps the old brief when the AI fails or answers nothing usable', async () => {
    await writeDigest('WS2026/maths/l1.pdf', [['limits']])
    const b1 = await updateBrief(env(JSON.stringify([{ title: 'Limits', summary: 's', pages: [] }])).e, COURSE)
    expect(await updateBrief(env(null).e, COURSE)).toEqual(b1)
    expect(await updateBrief(env('sorry, no').e, COURSE)).toEqual(b1)
    expect(await readBrief(root, COURSE)).toEqual(b1)
  })

  it('readBrief is null for a missing or invalid file', async () => {
    expect(await readBrief(root, COURSE)).toBeNull()
    await mkdir(join(briefAbs(), '..'), { recursive: true })
    await writeFile(briefAbs(), '---\ncourse: x\n---\nno json here')
    expect(await readBrief(root, COURSE)).toBeNull()
  })
})

describe('createBriefUpdater', () => {
  it('runs updateBrief once per course after 2 quiet minutes', async () => {
    vi.useFakeTimers()
    try {
      await writeDigest('WS2026/maths/l1.pdf', [['limits']])
      const { e, calls } = env(JSON.stringify([{ title: 'Limits', summary: 's', pages: [] }]))
      const u = createBriefUpdater(e)
      u.digestDone('WS2026/maths/l1.pdf')
      await vi.advanceTimersByTimeAsync(90_000)
      u.digestDone('WS2026/maths/l2.pdf')
      await vi.advanceTimersByTimeAsync(90_000)
      expect(calls).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(31_000)
      // updateBrief reads real files, so give it real time to reach the AI call.
      await vi.waitFor(() => expect(calls).toHaveLength(1))
      await vi.advanceTimersByTimeAsync(300_000)
      expect(calls).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a rejecting update is swallowed and the old brief stays', async () => {
    await writeDigest('WS2026/maths/l1.pdf', [['limits']])
    const b1 = await updateBrief(env(JSON.stringify([{ title: 'Limits', summary: 's', pages: [] }])).e, COURSE)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const run = vi.fn(async () => Promise.reject(new Error('boom')))
      const { e } = env('x', { ai: { run } })
      const unhandled = vi.fn()
      process.on('unhandledRejection', unhandled)
      try {
        createBriefUpdater(e, { delayMs: 10 }).digestDone('WS2026/maths/l1.pdf')
        await vi.advanceTimersByTimeAsync(50)
        await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
        await vi.advanceTimersByTimeAsync(50)
        await new Promise<void>((r) => setImmediate(r))
        expect(unhandled).not.toHaveBeenCalled()
      } finally {
        process.off('unhandledRejection', unhandled)
      }
    } finally {
      vi.useRealTimers()
    }
    expect(await readBrief(root, COURSE)).toEqual(b1)
  })

  it('calls onUpdated with the course and the stored brief; a throwing hook is swallowed', async () => {
    await writeDigest('WS2026/maths/l1.pdf', [['limits']])
    const { e } = env(JSON.stringify([{ title: 'Limits', summary: 's', pages: [] }]))
    const seen: { course: string; brief: Brief }[] = []
    const u = createBriefUpdater(e, {
      delayMs: 5,
      onUpdated: (course, b) => {
        seen.push({ course, brief: b })
        throw new Error('hook failed')
      },
    })
    u.digestDone('WS2026/maths/l1.pdf')
    await vi.waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]?.course).toBe(COURSE)
    expect(seen[0]?.brief).toEqual(await readBrief(root, COURSE))
    // the chain survives a throwing hook: a second update still runs
    u.digestDone('WS2026/maths/l1.pdf')
    await vi.waitFor(() => expect(seen).toHaveLength(2))
    u.dispose()
  })

  it('dispose cancels pending updates', async () => {
    vi.useFakeTimers()
    try {
      await writeDigest('WS2026/maths/l1.pdf', [['limits']])
      const { e, calls } = env(JSON.stringify([{ title: 'Limits', summary: 's', pages: [] }]))
      const u = createBriefUpdater(e, { delayMs: 10 })
      u.digestDone('WS2026/maths/l1.pdf')
      u.dispose()
      await vi.advanceTimersByTimeAsync(5000)
      expect(calls).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('connections and corrupt files', () => {
  const topic = { title: 'Limits', summary: 's', pages: [] }

  it('stores connections from an object answer and keeps them when a bare array answers', async () => {
    await writeDigest('WS2026/maths/l1.pdf', [['limits']])
    const b1 = await updateBrief(env(JSON.stringify({ topics: [topic], connections: 'L2 builds on L1.' })).e, COURSE)
    expect(b1.connections).toBe('L2 builds on L1.')
    expect(b1.topics).toHaveLength(1)
    const b2 = await updateBrief(env(JSON.stringify([{ ...topic, id: b1.topics[0]?.id, title: 'Limits 2' }])).e, COURSE)
    expect(b2.topics[0]?.title).toBe('Limits 2')
    expect(b2.connections).toBe('L2 builds on L1.')
    expect((await readBrief(root, COURSE))?.connections).toBe('L2 builds on L1.')
  })

  it('a corrupt brief.md is renamed aside, not overwritten', async () => {
    await writeDigest('WS2026/maths/l1.pdf', [['limits']])
    await mkdir(join(briefAbs(), '..'), { recursive: true })
    await writeFile(briefAbs(), '---\ncourse: x\n---\nweak: precious')
    const b = await updateBrief(env(JSON.stringify([topic])).e, COURSE)
    expect(b.topics).toHaveLength(1)
    const dir = join(briefAbs(), '..')
    const kept = (await readdir(dir)).filter((n) => n.startsWith('brief.corrupt-'))
    expect(kept).toEqual(['brief.corrupt-20261210-100000.md'])
    expect(await readFile(join(dir, kept[0] as string), 'utf8')).toContain('precious')
    expect(await readBrief(root, COURSE)).toEqual(b)
    // second corruption in the same second gets a suffix
    await writeFile(briefAbs(), 'garbage')
    await updateBrief(env(JSON.stringify([topic])).e, COURSE)
    expect((await readdir(dir)).filter((n) => n.startsWith('brief.corrupt-')).sort()).toEqual(['brief.corrupt-20261210-100000-2.md', 'brief.corrupt-20261210-100000.md'])
  })
})
