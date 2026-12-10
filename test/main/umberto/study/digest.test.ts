import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AiRequest, AiResult } from '../../../../src/main/ai/AiLayer'
import { createDigestQueue, digestStatus, makeDigest, SplitUnavailableError, wholeFileSplitter, type StudyEnv } from '../../../../src/main/umberto/study/digest'
import { parseDigest } from '../../../../src/main/umberto/study/digest-format'
import { digestPathFor } from '../../../../src/main/umberto/study/paths'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'digest-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const NOW = new Date('2026-12-10T10:00:00Z')

async function addFile(rel: string, bytes = 'pdf-bytes'): Promise<string> {
  const abs = join(root, 'uni', ...rel.split('/'))
  await mkdir(join(abs, '..'), { recursive: true })
  await writeFile(abs, bytes)
  return abs
}

interface Call {
  req: AiRequest
  attached: string[]
}

/** Fake Claude: answers every page of the asked range, found in the course-material part ("pages A-B" or "Page N:" blocks). */
function fakeAi(opts: { onCall?: (n: number, req: AiRequest) => Promise<void> | void; provider?: (n: number) => AiResult['provider'] } = {}) {
  const calls: Call[] = []
  const ai: StudyEnv['ai'] = {
    async run(req) {
      calls.push({ req, attached: (req.attachments ?? []).map((a) => a.name) })
      await opts.onCall?.(calls.length, req)
      const material = req.input.find((p) => p.source === 'course-material')?.text ?? ''
      const pages: number[] = []
      const range = /pages (\d+)-(\d+)/.exec(material)
      if (range) for (let p = Number(range[1]); p <= Number(range[2]); p++) pages.push(p)
      else for (const m of material.matchAll(/^Page (\d+):/gm)) pages.push(Number(m[1]))
      const out = pages.map((p) => `## Page ${p}\n\nText ${p}\n\n### Formulas\n\n$$x_${p}$$\n\n### Figures\n\n### Topics\n\ntopic ${p}\n`)
      return { ok: true, provider: opts.provider?.(calls.length) ?? 'claude', output: out.join('\n'), durationMs: 1 }
    },
  }
  return { ai, calls }
}

function env(over: Partial<StudyEnv> & { pages?: number } = {}): StudyEnv {
  const { pages = 23, ...rest } = over
  return {
    dataRoot: root,
    ai: fakeAi().ai,
    now: () => NOW,
    pdfText: async (_p, wanted) => ({ count: pages, texts: new Map(wanted.map((n) => [n, `page text ${n}`])) }),
    exams: async () => [],
    fallbackActive: () => false,
    splitPdf: async (abs) => {
      const tmp = join(root, `staged-${Math.random()}.pdf`)
      await copyFile(abs, tmp)
      return { absPath: tmp, cleanup: () => rm(tmp, { force: true }) }
    },
    ...rest,
  }
}

const readDigest = async (pdf: string) => parseDigest(await readFile(join(root, 'uni', ...digestPathFor(pdf).split('/')), 'utf8'))
const rangeOf = (c: Call) => /pages (\d+)-(\d+)/.exec(c.req.input.find((p) => p.source === 'course-material')?.text ?? '')?.slice(1, 3).join('-')

describe('makeDigest', () => {
  it('makes a digest in 10-page chunks', async () => {
    await addFile('WS2026/algo/l1.pdf')
    const { ai, calls } = fakeAi()
    const d = await makeDigest(env({ ai }), 'WS2026/algo/l1.pdf')
    expect(calls.map((c) => c.req.task)).toEqual(['umberto-digest', 'umberto-digest', 'umberto-digest'])
    expect(calls.map(rangeOf)).toEqual(['1-10', '11-20', '21-23'])
    expect(calls.map((c) => c.attached)).toEqual([['lecture-p01-10.pdf'], ['lecture-p11-20.pdf'], ['lecture-p21-23.pdf']])
    expect(calls[0]?.req.input.some((p) => p.source === 'instruction')).toBe(true)
    expect(JSON.stringify(calls[0]?.req)).not.toContain('l1.pdf')
    expect(d.items.map((i) => i.page)).toEqual(Array.from({ length: 23 }, (_, i) => i + 1))
    expect(d.mode).toBe('visual')
    expect(await readDigest('WS2026/algo/l1.pdf')).toEqual(d)
    expect(await digestStatus(env(), 'WS2026/algo/l1.pdf')).toBe('current')
  })

  it('stores sha256 of the bytes it read', async () => {
    const abs = await addFile('WS2026/algo/l1.pdf', 'before')
    const { ai } = fakeAi({ onCall: async (n) => void (n === 2 && (await writeFile(abs, 'after'))) })
    await makeDigest(env({ ai }), 'WS2026/algo/l1.pdf')
    expect(await digestStatus(env(), 'WS2026/algo/l1.pdf')).toBe('stale')
  })

  it('falls back to page text without attachments when the limit hits mid-digest', async () => {
    await addFile('WS2026/algo/l1.pdf')
    const { ai, calls } = fakeAi({ provider: (n) => (n === 2 ? 'opencode' : 'claude') })
    const d = await makeDigest(env({ ai }), 'WS2026/algo/l1.pdf')
    // chunk 2 is redone as text (its first answer came from a text-blind provider), then chunk 3.
    expect(calls.map((c) => c.attached.length)).toEqual([1, 1, 0, 0])
    const text = calls[2]?.req.input.find((p) => p.source === 'course-material')?.text ?? ''
    expect(text).toContain('Page 11:\npage text 11')
    expect(d.mode).toBe('text')
    expect(d.items).toHaveLength(23)
    expect(await digestStatus(env(), 'WS2026/algo/l1.pdf')).toBe('text-only')
  })

  it('uses text mode from the start when the PDF cannot be split', async () => {
    await addFile('WS2026/algo/big.pdf')
    const { ai, calls } = fakeAi()
    const d = await makeDigest(env({ ai, splitPdf: wholeFileSplitter(23) }), 'WS2026/algo/big.pdf')
    expect(calls.every((c) => c.attached.length === 0)).toBe(true)
    expect(calls).toHaveLength(3)
    expect(d.mode).toBe('text')
  })

  it('wholeFileSplitter returns the original for short PDFs and throws otherwise', async () => {
    const abs = await addFile('WS2026/algo/s.pdf')
    const split = await wholeFileSplitter(8)(abs, 1, 8)
    expect(split.absPath).toBe(abs)
    await split.cleanup()
    await expect(wholeFileSplitter(11)(abs, 1, 10)).rejects.toBeInstanceOf(SplitUnavailableError)
  })

  it('writes "(no readable content)" for a page without a text layer in text mode, and invents nothing', async () => {
    await addFile('WS2026/algo/l1.pdf')
    const { ai, calls } = fakeAi()
    const pdfText: StudyEnv['pdfText'] = async (_p, wanted) => ({ count: 3, texts: new Map(wanted.map((n) => [n, n === 2 ? '' : `t${n}`])) })
    const d = await makeDigest(env({ ai, pdfText, splitPdf: wholeFileSplitter(11) }), 'WS2026/algo/l1.pdf')
    expect(d.mode).toBe('text')
    expect(d.items.find((i) => i.page === 2)).toMatchObject({ text: '(no readable content)', formulas: [], figures: [], topics: [] })
    expect(d.items.find((i) => i.page === 1)?.text).toBe('Text 1')
    expect(calls[0]?.req.input.find((p) => p.source === 'course-material')?.text).not.toContain('Page 2:')
  })

  it('refuses a path outside uni/', async () => {
    await expect(makeDigest(env(), '../x.pdf')).rejects.toThrow()
  })
})

describe('digest queue', () => {
  it('scan orders by nearest exam, prioritised file first', async () => {
    for (const f of ['WS2026/a/a1.pdf', 'WS2026/b/b1.pdf', 'WS2026/c/c1.pdf']) await addFile(f)
    const seen: string[] = []
    const e = env({
      pages: 2,
      exams: async () => [
        { course: 'WS2026/b', date: '2027-01-20' },
        { course: 'c', date: '2027-01-10' },
        { course: 'a', date: '2026-11-01' }, // past: ignored
      ],
      splitPdf: async (abs) => {
        seen.push(abs)
        return { absPath: abs, cleanup: async () => {} }
      },
    })
    // a1 is prioritised; c has the nearest exam, then b.
    const q = createDigestQueue(e)
    q.prioritise('WS2026/a/a1.pdf')
    await q.scan()
    const names = seen.map((s) => s.replaceAll('\\', '/').split('/').slice(-2).join('/'))
    expect(names).toEqual(['a/a1.pdf', 'c/c1.pdf', 'b/b1.pdf'])
    expect(q.pending()).toEqual([])
  })

  it('scan skips current digests and non-PDFs', async () => {
    await addFile('WS2026/a/a1.pdf')
    await addFile('WS2026/a/a2.pdf')
    await addFile('WS2026/a/notes.txt')
    await addFile('SS2026/a/old.pdf')
    const { ai, calls } = fakeAi()
    const e = env({ ai, pages: 1 })
    await makeDigest(e, 'WS2026/a/a1.pdf')
    calls.length = 0
    await createDigestQueue(e).scan()
    expect(calls).toHaveLength(1)
    expect(await digestStatus(e, 'WS2026/a/a2.pdf')).toBe('current')
    expect(await digestStatus(e, 'WS2026/a/notes.txt')).toBe('missing')
    expect(await digestStatus(e, 'SS2026/a/old.pdf')).toBe('missing')
  })

  it('one failing file does not stop the others', async () => {
    await addFile('WS2026/a/a1.pdf')
    await addFile('WS2026/a/a2.pdf')
    let n = 0
    const ai: StudyEnv['ai'] = {
      async run() {
        n++
        return n === 1 ? { ok: false, provider: 'claude', error: 'x', durationMs: 1 } : { ok: true, provider: 'claude', output: '## Page 1\n\nhi\n', durationMs: 1 }
      },
    }
    const e = env({ ai, pages: 1 })
    await createDigestQueue(e).scan()
    expect(await digestStatus(e, 'WS2026/a/a1.pdf')).toBe('missing')
    expect(await digestStatus(e, 'WS2026/a/a2.pdf')).toBe('current')
  })

  it('a scan asked for during a run triggers another pass', async () => {
    await addFile('WS2026/a/a1.pdf')
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { ai } = fakeAi({ onCall: async (n) => void (n === 1 && (await gate)) })
    const e = env({ ai, pages: 1 })
    const q = createDigestQueue(e)
    const first = q.scan()
    await new Promise((r) => setTimeout(r, 50))
    await addFile('WS2026/a/a2.pdf') // synced while the first file is being digested
    const second = q.scan()
    release()
    await Promise.all([first, second])
    expect(await digestStatus(e, 'WS2026/a/a2.pdf')).toBe('current')
  })

  it('prioritise digests a file on its own, also outside the current semester, and forgets it afterwards', async () => {
    await addFile('SS2026/a/old.pdf')
    const e = env({ pages: 1 })
    const q = createDigestQueue(e)
    q.prioritise('SS2026/a/old.pdf')
    q.prioritise('SS2026/a/missing.pdf') // not eligible: dropped, no crash
    await q.scan()
    expect(await digestStatus(e, 'SS2026/a/old.pdf')).toBe('current')
    expect(q.pending()).toEqual([])
  })

  it('prioritising an ineligible path twice does not drop another prioritised file', async () => {
    for (const f of ['WS2026/x/a.pdf', 'WS2026/x/z.pdf', 'WS2026/y/c.pdf']) await addFile(f)
    const seen: string[] = []
    const e = env({
      pages: 1,
      exams: async () => [{ course: 'y', date: '2027-01-10' }],
      splitPdf: async (abs) => {
        seen.push(abs.replaceAll('\\', '/').split('/').at(-1) ?? '')
        return { absPath: abs, cleanup: async () => {} }
      },
    })
    const q = createDigestQueue(e)
    q.prioritise('WS2026/x/a.pdf')
    q.prioritise('WS2026/x/z.pdf')
    q.prioritise('WS2026/x/nope.pdf')
    q.prioritise('WS2026/x/nope.pdf')
    await q.scan()
    expect(seen).toEqual(['z.pdf', 'a.pdf', 'c.pdf'])
  })

  it('scan redoes text-only digests only when Claude is back and the PDF can be split', async () => {
    await addFile('WS2026/a/short.pdf')
    await addFile('WS2026/a/long.pdf')
    const limited = fakeAi({ provider: () => 'opencode' })
    const pdfText: StudyEnv['pdfText'] = async (p, wanted) => ({ count: p.endsWith('long.pdf') ? 23 : 5, texts: new Map(wanted.map((n) => [n, `t${n}`])) })
    const e0 = env({ ai: limited.ai, pdfText })
    await makeDigest(e0, 'WS2026/a/short.pdf')
    await makeDigest(e0, 'WS2026/a/long.pdf')
    expect(await digestStatus(e0, 'WS2026/a/short.pdf')).toBe('text-only')

    // fallback still active: nothing is redone
    const busy = fakeAi()
    await createDigestQueue(env({ ai: busy.ai, pdfText, fallbackActive: () => true })).scan()
    expect(busy.calls).toHaveLength(0)

    // Claude is back: the 5-page one is redone visually, the 23-page one (default canSplit says no) is not queued
    const back = fakeAi()
    const e1 = env({ ai: back.ai, pdfText })
    await createDigestQueue(e1).scan()
    expect(back.calls.map((c) => c.attached)).toEqual([['lecture-p01-05.pdf']])
    expect(await digestStatus(e1, 'WS2026/a/short.pdf')).toBe('current')
    expect(await digestStatus(e1, 'WS2026/a/long.pdf')).toBe('text-only')
  })

  it('missing and stale come before text-only redo', async () => {
    await addFile('WS2026/a/a-text.pdf')
    await addFile('WS2026/a/z-new.pdf')
    await makeDigest(env({ ai: fakeAi({ provider: () => 'opencode' }).ai, pages: 2 }), 'WS2026/a/a-text.pdf')
    const seen: string[] = []
    const e = env({
      pages: 2,
      splitPdf: async (abs) => {
        seen.push(abs.replaceAll('\\', '/').split('/').at(-1) ?? '')
        return { absPath: abs, cleanup: async () => {} }
      },
    })
    await createDigestQueue(e).scan()
    expect(seen).toEqual(['z-new.pdf', 'a-text.pdf'])
  })
})

describe('edge cases', () => {
  it('does not store a digest for a PDF with no pages', async () => {
    await addFile('WS2026/a/empty.pdf')
    const e = env({ pages: 0 })
    await expect(makeDigest(e, 'WS2026/a/empty.pdf')).rejects.toThrow(/no pages/)
    expect(await digestStatus(e, 'WS2026/a/empty.pdf')).toBe('missing')
  })
})
