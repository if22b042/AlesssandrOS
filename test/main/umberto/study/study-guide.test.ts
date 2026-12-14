import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { StudyEnv } from '../../../../src/main/umberto/study/digest'
import { createGuide } from '../../../../src/main/umberto/study/study-guide'
import { createTimeKeeper, editChecklist, minutesDone, readChecklist, readGrades, saveGrades } from '../../../../src/main/umberto/study/study-records'

let root: string
let now: Date
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'guide-'))
  now = new Date('2026-12-11T10:00:00Z')
})
afterEach(() => rm(root, { recursive: true, force: true }))

function env(output: string, calls: string[]): StudyEnv {
  return {
    dataRoot: root,
    ai: {
      async run(req) {
        calls.push(req.task)
        return { ok: true, provider: 'claude', output, durationMs: 1 }
      },
    },
    now: () => now,
    pdfText: async () => ({ count: 0, texts: new Map() }),
    exams: async () => [
      { course: 'WS2026/algo', date: '2026-12-14', milestoneId: 'm1', title: 'Algo' },
      { course: 'WS2026/db', date: '2026-12-14', milestoneId: 'm2', title: 'Databases' },
    ],
    fallbackActive: () => false,
    splitPdf: async (abs) => ({ absPath: abs, cleanup: async () => {} }),
  }
}

describe('study guide', () => {
  it('clamps hours, ignores unknown exams, fills missing ones and asks at most once an hour', async () => {
    const calls: string[] = []
    const guide = createGuide(env(JSON.stringify({ exams: [{ id: 'm2', toughness: 'hard', hours: 40, weak: ['SQL'], reason: 'dense' }, { id: 'zz', toughness: 'easy', hours: 1 }] }), calls), { list: async () => [] })
    expect((await guide.get()).exams.every((e) => e.estimated)).toBe(true)
    expect(calls).toEqual([])
    const made = await guide.refresh()
    expect(made.exams.map((e) => [e.milestoneId, e.hours, e.estimated])).toEqual([
      ['m2', 12, false],
      ['m1', 1, true],
    ])
    expect(made.toughest).toBe('m2')
    await guide.refresh()
    expect(calls).toHaveLength(1)
  })
})

describe('study records', () => {
  it('counts one minute per course and clock minute', async () => {
    const keeper = createTimeKeeper(root, () => now)
    await keeper.tick('WS2026/algo', 'reader')
    await keeper.tick('WS2026/algo', 'quiz')
    now = new Date(now.getTime() + 60_000)
    await keeper.tick('WS2026/algo', 'reader')
    expect(await minutesDone(root, 'WS2026/algo')).toBe(2)
  })

  it('refuses thresholds that do not increase', async () => {
    await expect(saveGrades(root, 'WS2026/algo', { components: [], thresholds: [50, 40, 75, 87] })).rejects.toThrow()
    expect((await readGrades(root, 'WS2026/algo')).thresholds).toEqual([50, 62.5, 75, 87.5])
  })
})

describe('two windows', () => {
  it('refuses a grade save made from an old copy', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'umb-rev-'))
    const a = await saveGrades(dir, 'WS2026/algo', { components: [], thresholds: [50, 62.5, 75, 87.5] })
    await saveGrades(dir, 'WS2026/algo', { ...a, ects: 6 })
    await expect(saveGrades(dir, 'WS2026/algo', { ...a, ects: 3 })).rejects.toThrow(/another window/)
    expect((await readGrades(dir, 'WS2026/algo')).ects).toBe(6)
  })
  it('keeps both checklist edits made at once', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'umb-chk-'))
    await Promise.all([editChecklist(dir, 'WS2026/algo', { kind: 'add', text: 'one' }), editChecklist(dir, 'WS2026/algo', { kind: 'add', text: 'two' })])
    expect((await readChecklist(dir, 'WS2026/algo')).map((i) => i.text).sort()).toEqual(['one', 'two'])
  })
})
