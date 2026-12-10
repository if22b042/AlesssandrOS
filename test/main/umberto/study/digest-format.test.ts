import { describe, expect, it } from 'vitest'
import { parseCourseId } from '../../../../src/main/umberto/paths'
import { parseChunkAnswer, parseDigest, serializeDigest, type Digest } from '../../../../src/main/umberto/study/digest-format'
import { briefPathFor, chatPathFor, digestPathFor, lessonPathFor, studyDirFor } from '../../../../src/main/umberto/study/paths'

const digest: Digest = {
  source: 'WS2026/Analysis 2/VO 05.pdf',
  hash: 'abc123',
  pages: 2,
  mode: 'visual',
  made: '2026-12-10T10:00:00Z',
  items: [
    {
      page: 1,
      text: 'Intro to sequences.\nSecond line of text.',
      formulas: ['\\sum_{n=1}^{\\infty} a_n', 'x^2 + y^2 = r^2'],
      figures: ['Figure 1: convergence plot'],
      topics: ['sequences', 'series'],
    },
    {
      page: 2,
      text: 'Limits.',
      formulas: [],
      figures: [],
      topics: ['limits'],
    },
  ],
}

describe('study paths', () => {
  it('reserves study as a semester name', () => {
    expect(() => parseCourseId('study/x')).toThrow('Invalid course')
  })

  it('maps a PDF to its digest path', () => {
    expect(digestPathFor('WS2026/Analysis 2/VO 05.pdf')).toBe('study/WS2026/Analysis 2/digests/VO 05.md')
  })

  it('maps a PDF to its lesson path', () => {
    expect(lessonPathFor('WS2026/Analysis 2/VO 05.pdf')).toBe('study/WS2026/Analysis 2/lessons/VO 05.md')
  })

  it('maps a course to its study folder, chats and brief', () => {
    expect(studyDirFor('WS2026/Analysis 2')).toBe('study/WS2026/Analysis 2')
    expect(chatPathFor('WS2026/Analysis 2', 'reader')).toBe('study/WS2026/Analysis 2/chats/reader.json')
    expect(chatPathFor('WS2026/Analysis 2', 'practice')).toBe('study/WS2026/Analysis 2/chats/practice.json')
    expect(chatPathFor('WS2026/Analysis 2', 'teach')).toBe('study/WS2026/Analysis 2/chats/teach.json')
    expect(briefPathFor('WS2026/Analysis 2')).toBe('study/WS2026/Analysis 2/brief.md')
  })

  it('rejects an invalid course id and an unknown chat surface', () => {
    expect(() => studyDirFor('study/x')).toThrow('Invalid course')
    expect(() => studyDirFor('WS2026/../x')).toThrow('Invalid course')
    expect(() => chatPathFor('WS2026/Analysis 2', 'bogus' as never)).toThrow()
  })
})

describe('digest format', () => {
  it('round trips a digest', () => {
    expect(parseDigest(serializeDigest(digest))).toEqual(digest)
  })

  it('writes frontmatter with the five keys', () => {
    const md = serializeDigest(digest)
    expect(md.startsWith('---\n')).toBe(true)
    expect(md).toContain('source: WS2026/Analysis 2/VO 05.pdf')
    expect(md).toContain('## Page 1')
    expect(md).toContain('### Formulas')
    expect(md).toContain('$$x^2 + y^2 = r^2$$')
    expect(md).toContain('- Figure 1: convergence plot')
    expect(md).toContain('### Topics')
  })

  it('returns null for garbage or missing frontmatter', () => {
    expect(parseDigest('just some text')).toBeNull()
    expect(parseDigest('')).toBeNull()
    expect(parseDigest('---\nsource: a\n---\n## Page 1\n')).toBeNull()
  })

  it('treats missing sections as empty arrays', () => {
    const md = serializeDigest(digest).replace(/### Figures[\s\S]*?### Topics/, '### Topics')
    const parsed = parseDigest(md)
    expect(parsed?.items[0]?.figures).toEqual([])
    expect(parsed?.items[0]?.topics).toEqual(['sequences', 'series'])
  })
})

describe('parseChunkAnswer', () => {
  const answer = [
    'Here are the pages.',
    '',
    '## Page 1',
    'First page text.',
    '### Formulas',
    '$$a = b$$',
    '### Figures',
    '- fig one',
    '### Topics',
    'alpha, beta',
    '',
    '## Page 2',
    'Second page.',
    '### Topics',
    'gamma',
    '',
    '## Page 3',
    'Third page.',
    '',
    '## Page 2',
    'Duplicate that must be ignored.',
    '',
    '## Page 9',
    'Outside the chunk.',
  ].join('\n')

  it('keeps pages within from..to and drops duplicates (first wins)', () => {
    const pages = parseChunkAnswer(answer, 1, 3)
    expect(pages.map((p) => p.page)).toEqual([1, 2, 3])
    expect(pages[1]?.text).toBe('Second page.')
  })

  it('parses the sections of each page', () => {
    const [first] = parseChunkAnswer(answer, 1, 1)
    expect(first).toEqual({
      page: 1,
      text: 'First page text.',
      formulas: ['a = b'],
      figures: ['fig one'],
      topics: ['alpha', 'beta'],
    })
  })

  it('gives empty arrays for missing sections', () => {
    const second = parseChunkAnswer(answer, 2, 2)[0]
    expect(second?.formulas).toEqual([])
    expect(second?.figures).toEqual([])
  })

  it('accepts a bare formula line, joins a multi-line $$ block, and accepts a bare figure line', () => {
    const md = [
      '## Page 1',
      '### Formulas',
      'e^{i\\pi} + 1 = 0',
      '$$',
      'a &= b',
      'c &= d',
      '$$',
      '$$ f = g $$',
      '### Figures',
      'Figure 2: bare figure line',
      '- dashed figure',
    ].join('\n')
    const [p] = parseChunkAnswer(md, 1, 1)
    expect(p?.formulas).toEqual(['e^{i\\pi} + 1 = 0', 'a &= b c &= d', 'f = g'])
    expect(p?.figures).toEqual(['Figure 2: bare figure line', 'dashed figure'])
  })

  it('returns [] for garbage', () => {
    expect(parseChunkAnswer('no pages here at all', 1, 5)).toEqual([])
    expect(parseChunkAnswer('', 1, 5)).toEqual([])
  })
})
