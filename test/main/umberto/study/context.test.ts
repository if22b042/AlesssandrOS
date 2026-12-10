import { describe, expect, it } from 'vitest'
import type { Brief } from '../../../../src/main/umberto/study/brief'
import type { Digest, DigestPage } from '../../../../src/main/umberto/study/digest-format'
import { buildAskRequest, capText, DEEP_CAP_CHARS, wantsAttachment } from '../../../../src/main/umberto/study/context'
import { ASK_INSTRUCTION, LESSON_INSTRUCTION } from '../../../../src/main/umberto/study/prompts'

const page = (n: number, over: Partial<DigestPage> = {}): DigestPage => ({ page: n, text: `text of page ${n}`, formulas: [], figures: [], topics: [], ...over })

function digest(source: string, pages: DigestPage[]): Digest {
  return { source, hash: 'h', pages: pages.length, mode: 'visual', made: '2026-12-10T10:00:00Z', items: pages }
}

const CUR = 'WS2026/algo/l2.pdf'
const brief: Brief = {
  course: 'WS2026/algo',
  made: '2026-12-10T10:00:00Z',
  examInfo: '',
  aliases: {},
  topics: [{ id: 't1', title: 'Sorting', summary: 'Sorting basics', pages: [] }],
  connections: '',
  weak: [],
  mistakes: '',
}
const base = {
  brief,
  file: CUR,
  page: 5,
  notes: [],
  history: { summary: '', recent: [] },
  question: 'What is this?',
}
const pages = (n: number, over: (p: number) => Partial<DigestPage> = () => ({})) => Array.from({ length: n }, (_, i) => page(i + 1, over(i + 1)))
const texts = (r: { input: { text: string }[] }): string => r.input.map((p) => p.text).join('\n')
const attachment = { absPath: 'C:/tmp/staged.pdf', name: 'lecture-p01-10.pdf', from: 1, to: 10 }

describe('buildAskRequest', () => {
  it('quick sends 3 pages and no attachment', () => {
    const digests = new Map([[CUR, digest(CUR, pages(10, () => ({ formulas: ['x'] })))]])
    const req = buildAskRequest({ ...base, depth: 'quick', digests, attachment })
    const t = texts(req)
    for (const n of [4, 5, 6]) expect(t).toContain(`text of page ${n}`)
    for (const n of [3, 7, 1]) expect(t).not.toContain(`text of page ${n}`)
    expect(req.task).toBe('umberto-ask')
    expect(req.attachments).toBeUndefined()
    expect(t).toContain('Sorting')
  })

  it('normal attaches the PDF only for a page with formulas/figures', () => {
    const plain = new Map([[CUR, digest(CUR, pages(10))]])
    const noAtt = buildAskRequest({ ...base, depth: 'normal', digests: plain, attachment })
    expect(noAtt.attachments).toBeUndefined()
    expect(texts(noAtt)).toContain('text of page 9')

    const withFormula = new Map([[CUR, digest(CUR, pages(10, (p) => (p === 5 ? { formulas: ['E=mc^2'] } : {})))]])
    const att = buildAskRequest({ ...base, depth: 'normal', digests: withFormula, attachment })
    expect(att.attachments).toEqual([{ absPath: attachment.absPath, name: attachment.name }])
    expect(texts(att)).toContain('lecture-p01-10.pdf')
    expect(texts(att)).toMatch(/pages 1-10/)

    const figOther = new Map([[CUR, digest(CUR, pages(10, (p) => (p === 6 ? { figures: ['a chart'] } : {})))]])
    expect(buildAskRequest({ ...base, depth: 'normal', digests: figOther, attachment }).attachments).toBeUndefined()
    expect(wantsAttachment('normal', withFormula.get(CUR), 5)).toBe(true)
    expect(wantsAttachment('normal', figOther.get(CUR), 5)).toBe(false)
    expect(wantsAttachment('quick', withFormula.get(CUR), 5)).toBe(false)
    expect(wantsAttachment('deep', undefined, 5)).toBe(true)
  })

  it('deep caps at 200 000 chars and keeps the current file', () => {
    const big = (name: string): Digest => digest(name, [page(1, { text: 'x'.repeat(60_000) })])
    const files = ['WS2026/algo/l1.pdf', 'WS2026/algo/l2.pdf', 'WS2026/algo/l3.pdf', 'WS2026/algo/l4.pdf', 'WS2026/algo/l5.pdf']
    const digests = new Map(files.map((f) => [f, big(f)]))
    const req = buildAskRequest({ ...base, file: 'WS2026/algo/l3.pdf', depth: 'deep', digests, attachment })
    const material = req.input.filter((p) => p.source === 'course-material' && p.text.includes('xxxx'))
    const total = material.reduce((n, p) => n + p.text.length, 0)
    expect(total).toBeLessThanOrEqual(DEEP_CAP_CHARS)
    const t = texts(req)
    expect(t).toContain('l3.pdf')
    expect(t).toContain('l2.pdf')
    expect(t).toContain('l4.pdf')
    expect(t).not.toContain('l1.pdf')
    expect(t).not.toContain('l5.pdf')
    expect(req.attachments).toHaveLength(1)
  })

  it('deep never drops the current file even when it alone exceeds the cap', () => {
    const digests = new Map([
      [CUR, digest(CUR, [page(1, { text: 'y'.repeat(DEEP_CAP_CHARS + 10) })])],
      ['WS2026/algo/l1.pdf', digest('WS2026/algo/l1.pdf', [page(1)])],
    ])
    const t = texts(buildAskRequest({ ...base, depth: 'deep', digests, attachment }))
    expect(t).toContain('yyyy')
    expect(t).not.toContain('l1.pdf')
  })

  it('selection and notes are included as uni-study; every part is tagged', () => {
    const digests = new Map([[CUR, digest(CUR, pages(10))]])
    const req = buildAskRequest({
      ...base,
      depth: 'quick',
      digests,
      selection: 'chosen words',
      notes: [{ id: 'n1', page: 5, quote: 'quoted bit', body: 'my note body' }],
      history: { summary: 'old summary', recent: [{ at: 'a', role: 'user', text: 'earlier question' }] },
    })
    const study = req.input.filter((p) => p.source === 'uni-study').map((p) => p.text).join('\n')
    expect(study).toContain('chosen words')
    expect(study).toContain('my note body')
    expect(study).toContain('quoted bit')
    expect(study).toContain('old summary')
    expect(study).toContain('earlier question')
    expect(study).toContain('What is this?')
    const instr = req.input.filter((p) => p.source === 'instruction')
    expect(instr).toHaveLength(1)
    expect(instr[0]?.text).toBe(ASK_INSTRUCTION)
    expect(req.input.every((p) => ['uni-study', 'course-material', 'instruction'].includes(p.source))).toBe(true)
  })

  it('uses fallback page text when the current file has no digest', () => {
    const req = buildAskRequest({ ...base, depth: 'quick', digests: new Map(), fallbackText: new Map([[5, 'raw text five'], [9, 'raw nine']]) })
    const t = texts(req)
    expect(t).toContain('raw text five')
    expect(t).not.toContain('raw nine')
    expect(texts(buildAskRequest({ ...base, depth: 'normal', digests: new Map(), fallbackText: new Map([[5, 'raw text five'], [9, 'raw nine']]) }))).toContain('raw nine')
  })

  it('caps page text sent without a digest, in every depth, against the same limit', () => {
    const huge = new Map([[1, 'z'.repeat(DEEP_CAP_CHARS * 2)]])
    const sum = (r: { input: { source: string; text: string }[] }): number => r.input.filter((p) => p.source === 'course-material').reduce((n, p) => n + p.text.length, 0)
    for (const depth of ['quick', 'normal', 'deep'] as const) {
      const req = buildAskRequest({ ...base, page: 1, depth, digests: new Map(), fallbackText: huge })
      expect(sum(req)).toBeLessThanOrEqual(DEEP_CAP_CHARS + 500)
      expect(texts(req)).toContain('Text cut here')
    }
    const other = new Map([['WS2026/algo/l1.pdf', digest('WS2026/algo/l1.pdf', [page(1, { text: 'x'.repeat(60_000) })])]])
    const deep = buildAskRequest({ ...base, page: 1, depth: 'deep', digests: other, fallbackText: new Map([[1, 'y'.repeat(150_000)]]) })
    expect(sum(deep)).toBeLessThanOrEqual(DEEP_CAP_CHARS + 500)
  })
})

describe('capText (also used for the lesson input)', () => {
  it('keeps short text and cuts long text with a marker', () => {
    expect(capText('abc')).toBe('abc')
    const cut = capText('q'.repeat(DEEP_CAP_CHARS + 5))
    expect(cut.length).toBeLessThan(DEEP_CAP_CHARS + 100)
    expect(cut).toContain('Text cut here')
  })
})

describe('instructions', () => {
  it('state the required rules', () => {
    expect(ASK_INSTRUCTION).toContain('[p. N]')
    expect(ASK_INSTRUCTION).toContain('[<file> p. N]')
    expect(ASK_INSTRUCTION).toMatch(/never narrow/)
    expect(LESSON_INSTRUCTION).toContain('250 words')
    expect(LESSON_INSTRUCTION).toContain('[p. N]')
  })
})
