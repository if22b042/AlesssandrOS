import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AiRequest } from '../../../../src/main/ai/AiLayer'
import { UmbertoError } from '../../../../src/main/umberto/paths'
import { updateBrief } from '../../../../src/main/umberto/study/brief'
import type { StudyEnv } from '../../../../src/main/umberto/study/digest'
import { serializeDigest } from '../../../../src/main/umberto/study/digest-format'
import { digestPathFor, evidencePathFor, examInfoPathFor, seenPathFor } from '../../../../src/main/umberto/study/paths'
import { registerRecords } from '../../../../src/main/umberto/study/records-ipc'
import {
  addExamFile,
  appendEvidence,
  markSeen,
  readEvidence,
  readExamInfo,
  readSeen,
  removeExamFile,
  saveExamInfoText,
  setOldExam,
} from '../../../../src/main/umberto/study/records'
import { CHANNELS } from '../../../../src/shared/ipc/channels'
import type { Evidence } from '../../../../src/shared/umberto'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'records-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const COURSE = 'WS2026/maths'
const NOW = new Date('2026-12-10T10:00:00Z')
const now = (): Date => NOW
const abs = (rel: string): string => join(root, 'uni', ...rel.split('/'))
const ev = (topic: string, ok = true): Evidence => ({ at: '2026-12-10T10:00:00.000Z', topic, kind: 'open', ok })
const b64 = (s: string): string => Buffer.from(s).toString('base64')

describe('evidence', () => {
  it('two parallel appends keep both items', async () => {
    await Promise.all([appendEvidence(root, COURSE, [ev('a')]), appendEvidence(root, COURSE, [ev('b')])])
    expect((await readEvidence(root, COURSE)).map((e) => e.topic).sort()).toEqual(['a', 'b'])
  })
  it('keeps the last 5000 items', async () => {
    await appendEvidence(root, COURSE, Array.from({ length: 5003 }, (_, i) => ev(`t${i}`)))
    const items = await readEvidence(root, COURSE)
    expect(items).toHaveLength(5000)
    expect(items[0]?.topic).toBe('t3')
  })
  it('renames a corrupt file aside and writes a fresh one', async () => {
    await mkdir(join(abs(evidencePathFor(COURSE)), '..'), { recursive: true })
    await writeFile(abs(evidencePathFor(COURSE)), '{not json')
    expect(await readEvidence(root, COURSE)).toEqual([])
    await appendEvidence(root, COURSE, [ev('a')])
    expect(await readEvidence(root, COURSE)).toHaveLength(1)
    const names = await readdir(join(abs(evidencePathFor(COURSE)), '..'))
    const aside = names.find((n) => n.startsWith('evidence.corrupt-'))
    expect(aside).toMatch(/^evidence\.corrupt-\d{8}-\d{6}\.json$/)
    expect(await readFile(join(abs(evidencePathFor(COURSE)), '..', aside ?? ''), 'utf8')).toBe('{not json')
  })
  it('rejects a malformed item', async () => {
    await expect(appendEvidence(root, COURSE, [{ at: 'x', topic: 't', kind: 'nope', ok: true } as never])).rejects.toThrow()
  })
})

describe('seen pages', () => {
  it('dedupes and sorts', async () => {
    const pdf = 'WS2026/maths/l1.pdf'
    await Promise.all([markSeen(root, pdf, 3), markSeen(root, pdf, 1), markSeen(root, pdf, 3), markSeen(root, `uni/${pdf}`, 2)])
    await markSeen(root, 'WS2026/maths/l2.pdf', 5)
    expect(await readSeen(root, COURSE)).toEqual({ [pdf]: [1, 2, 3], 'WS2026/maths/l2.pdf': [5] })
    expect(JSON.parse(await readFile(abs(seenPathFor(COURSE)), 'utf8')).version).toBe(1)
  })
  it('rejects a bad page or a path without a file', async () => {
    await expect(markSeen(root, 'WS2026/maths/l1.pdf', 0)).rejects.toThrow(UmbertoError)
    await expect(markSeen(root, 'WS2026/maths', 1)).rejects.toThrow(UmbertoError)
  })
})

describe('exam info', () => {
  it('is empty before anything is saved', async () => {
    expect(await readExamInfo(root, COURSE)).toEqual({ text: '', updated: null, files: [] })
  })
  it('saves text with an updated stamp', async () => {
    const info = await saveExamInfoText(root, COURSE, 'open book\n\n---\nsecond part', now)
    expect(info).toMatchObject({ text: 'open book\n\n---\nsecond part', updated: NOW.toISOString(), files: [] })
    expect(await readExamInfo(root, COURSE)).toEqual(info)
  })
  it('adds files with a free name, marks and removes them', async () => {
    await addExamFile(root, COURSE, 'old.txt', b64('q1'), now)
    const second = await addExamFile(root, COURSE, 'old.txt', b64('q2'), now)
    expect(second.files.map((f) => f.name)).toEqual(['old (2).txt', 'old.txt'])
    expect(second.files[0]).toMatchObject({ path: 'study/WS2026/maths/exam-info/old (2).txt', kind: 'text', oldExam: false })
    const marked = await setOldExam(root, COURSE, 'old.txt', true, now)
    expect(marked.files.find((f) => f.name === 'old.txt')?.oldExam).toBe(true)
    expect((await setOldExam(root, COURSE, 'old.txt', false, now)).files.every((f) => !f.oldExam)).toBe(true)
    await setOldExam(root, COURSE, 'old.txt', true, now)
    const left = await removeExamFile(root, COURSE, 'old.txt', now)
    expect(left.files.map((f) => f.name)).toEqual(['old (2).txt'])
    expect(await readFile(abs(examInfoPathFor(COURSE)), 'utf8')).toContain('oldExam: []')
  })
  it('stores a safe name for a path-like upload name and refuses other file types', async () => {
    const info = await addExamFile(root, COURSE, '../x.pdf', b64('%PDF-1.4 x'), now)
    expect(info.files.map((f) => f.name)).toEqual(['x.pdf'])
    expect(await readdir(abs('study/WS2026'))).toEqual(['maths'])
    await expect(addExamFile(root, COURSE, 'run.exe', b64('x'), now)).rejects.toThrow(UmbertoError)
  })
  it('refuses unsafe names to remove or mark, and a missing file to mark', async () => {
    for (const bad of ['..', '.', '../x.pdf', 'a/b.pdf', 'a\\b.pdf', '']) {
      await expect(removeExamFile(root, COURSE, bad, now)).rejects.toThrow(UmbertoError)
      await expect(setOldExam(root, COURSE, bad, true, now)).rejects.toThrow(UmbertoError)
    }
    await expect(setOldExam(root, COURSE, 'missing.pdf', true, now)).rejects.toThrow(UmbertoError)
  })
  it('acts only on listed exam files and leaves exam-info.md alone when the name is missing', async () => {
    await addExamFile(root, COURSE, 'old.txt', b64('q1'), now)
    const dir = join(abs(examInfoPathFor(COURSE)), '..', 'exam-info')
    await writeFile(join(dir, '.hidden'), 'x')
    await writeFile(join(dir, 'run.exe'), 'x')
    const before = await readFile(abs(examInfoPathFor(COURSE)), 'utf8')
    for (const name of ['.hidden', 'run.exe', 'gone.txt', 'old.txt:stream']) {
      await expect(removeExamFile(root, COURSE, name, now)).rejects.toThrow(UmbertoError)
      await expect(setOldExam(root, COURSE, name, true, now)).rejects.toThrow(UmbertoError)
    }
    expect(await readFile(abs(examInfoPathFor(COURSE)), 'utf8')).toBe(before)
    expect((await readdir(dir)).sort()).toEqual(['.hidden', 'old.txt', 'run.exe'])
  })
  it('renames a corrupt exam-info.md aside instead of overwriting it', async () => {
    await mkdir(join(abs(examInfoPathFor(COURSE)), '..'), { recursive: true })
    await writeFile(abs(examInfoPathFor(COURSE)), 'no frontmatter, my notes')
    expect((await readExamInfo(root, COURSE)).text).toBe('')
    await saveExamInfoText(root, COURSE, 'fresh', now)
    const names = await readdir(join(abs(examInfoPathFor(COURSE)), '..'))
    const aside = names.find((n) => n.startsWith('exam-info.corrupt-'))
    expect(aside).toBeDefined()
    expect(await readFile(join(abs(examInfoPathFor(COURSE)), '..', aside ?? ''), 'utf8')).toBe('no frontmatter, my notes')
  })

  it('saving exam info while the brief updater runs leaves both files intact', async () => {
    const pdf = `${COURSE}/l1.pdf`
    const dAbs = abs(digestPathFor(pdf))
    await mkdir(join(dAbs, '..'), { recursive: true })
    await writeFile(dAbs, serializeDigest({ source: pdf, hash: 'h', pages: 1, mode: 'visual', made: 'm', items: [{ page: 1, text: 't', formulas: [], figures: [], topics: ['limits'] }] }))
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    const calls: AiRequest[] = []
    const env: StudyEnv = {
      dataRoot: root,
      ai: {
        async run(req) {
          calls.push(req)
          await gate
          return { ok: true, provider: 'claude', output: JSON.stringify([{ title: 'Limits', summary: 's', pages: [] }]), durationMs: 1 }
        },
      },
      now,
      pdfText: async () => ({ count: 1, texts: new Map() }),
      exams: async () => [],
      splitPdf: async (a) => ({ absPath: a, cleanup: async () => {} }),
      fallbackActive: () => false,
    }
    const running = updateBrief(env, COURSE)
    await new Promise((r) => setTimeout(r, 20))
    await saveExamInfoText(root, COURSE, 'closed book', now)
    release()
    const brief = await running
    expect(calls).toHaveLength(1)
    expect(brief.topics).toHaveLength(1)
    expect((await readExamInfo(root, COURSE)).text).toBe('closed book')
    // The next update mirrors the text into the brief.
    const again = await updateBrief({ ...env, ai: { run: async () => ({ ok: true, provider: 'claude', output: JSON.stringify([{ id: brief.topics[0]?.id, title: 'Limits', summary: 's', pages: [] }]), durationMs: 1 }) } }, COURSE)
    expect(again.examInfo).toBe('closed book')
    expect((await readExamInfo(root, COURSE)).text).toBe('closed book')
  })
})

describe('registerRecords', () => {
  function setup() {
    const handlers = new Map<string, (p: unknown) => unknown>()
    registerRecords({ handle: ((c: string, fn: (p: unknown) => unknown) => void handlers.set(c, fn)) as never, dataRoot: root, now })
    return <T>(channel: string, payload?: unknown): Promise<T> => Promise.resolve(handlers.get(channel)?.(payload)) as Promise<T>
  }
  const u = CHANNELS.umberto

  it('registers the six channels and round-trips exam info', async () => {
    const call = setup()
    expect((await call<{ text: string }>(u.examInfoSave, { course: COURSE, text: 'hi' })).text).toBe('hi')
    expect((await call<{ text: string }>(u.examInfo, { course: COURSE })).text).toBe('hi')
    const added = await call<{ files: { name: string }[] }>(u.examInfoAdd, { course: COURSE, name: 'e.txt', base64: b64('x') })
    expect(added.files.map((f) => f.name)).toEqual(['e.txt'])
    expect((await call<{ files: { oldExam: boolean }[] }>(u.examInfoMark, { course: COURSE, name: 'e.txt', oldExam: true })).files[0]?.oldExam).toBe(true)
    expect((await call<{ files: unknown[] }>(u.examInfoRemove, { course: COURSE, name: 'e.txt' })).files).toEqual([])
  })
  it('validates payloads', async () => {
    const call = setup()
    await expect(call(u.examInfoSave, { course: COURSE, text: 'x'.repeat(50_001) })).rejects.toThrow()
    await expect(call(u.examInfoSave, { course: COURSE, text: 'x', extra: 1 })).rejects.toThrow()
    await expect(call(u.examInfo, { course: '../etc' })).rejects.toThrow(UmbertoError)
    await expect(call(u.examInfoRemove, { course: COURSE, name: '..' })).rejects.toThrow(UmbertoError)
  })
  it('page-seen takes PDFs only', async () => {
    const call = setup()
    await mkdir(abs('WS2026/maths'), { recursive: true })
    await writeFile(abs('WS2026/maths/l1.pdf'), '%PDF-1.4')
    await writeFile(abs('WS2026/maths/n.txt'), 'x')
    await call(u.pageSeen, { path: 'WS2026/maths/l1.pdf', page: 2 })
    expect(await readSeen(root, COURSE)).toEqual({ 'WS2026/maths/l1.pdf': [2] })
    await expect(call(u.pageSeen, { path: 'WS2026/maths/n.txt', page: 1 })).rejects.toThrow(UmbertoError)
    await expect(call(u.pageSeen, { path: 'WS2026/maths/missing.pdf', page: 1 })).rejects.toThrow()
  })
})
