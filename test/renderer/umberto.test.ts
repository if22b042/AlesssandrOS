import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ask, askPayload, createLessonCache, splitCitations, statusLines, type Invoke } from '../../src/renderer/umberto/claudeModel'
import { Markdown, StatusLines } from '../../src/renderer/umberto/ClaudeColumn'
import { bytesToBase64, clampPage, formatSize, isCollectionName, lastSyncText, matchPages, normalizeMoodleUrl, pickSemester, signInErrorText, stepZoom, windowTitle } from '../../src/renderer/umberto/model'

describe('umberto model', () => {
  it('window title carries the pdf name for Tito', () => {
    expect(windowTitle('slides.pdf')).toBe('AlessandrOS — slides.pdf')
    expect(windowTitle(null)).toBe('AlessandrOS')
  })
  it('sign-in errors are calm', () => {
    expect(signInErrorText(new Error('Moodle sign-in failed: check username and password'))).toBe('Wrong username or password')
    expect(signInErrorText(new Error('fetch failed'))).toBe('Moodle not reachable')
  })
  it('accepts only https moodle addresses', () => {
    expect(normalizeMoodleUrl('moodle.technikum-wien.at/')).toBe('https://moodle.technikum-wien.at')
    expect(normalizeMoodleUrl('http://x.at')).toBeNull()
    expect(normalizeMoodleUrl('https://u:p@x.at')).toBeNull()
    expect(normalizeMoodleUrl('')).toBeNull()
  })
  it('pages, zoom and search', () => {
    expect(clampPage(0, 10)).toBe(1)
    expect(clampPage(99, 10)).toBe(10)
    expect(clampPage(NaN, 10)).toBe(1)
    expect(stepZoom(1, 1)).toBe(1.25)
    expect(stepZoom(0.5, -1)).toBe(0.5)
    expect(stepZoom(4, 1)).toBe(4)
    expect(matchPages(['Big O', 'nothing', 'big big'], ' big ')).toEqual([
      { page: 1, count: 1 },
      { page: 3, count: 2 },
    ])
    expect(matchPages(['a'], '')).toEqual([])
  })
  it('formats sizes, sync time, names and base64', () => {
    expect(formatSize(512)).toBe('512 B')
    expect(formatSize(2048)).toBe('2 KB')
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(lastSyncText(null, new Date())).toBe('Not synced yet')
    expect(lastSyncText('2026-11-26T09:15:00Z', new Date('2026-11-26T12:00:00Z'))).toBe('Last sync 10:15')
    expect(isCollectionName('Exam prep')).toBe(true)
    expect(isCollectionName('..')).toBe(false)
    expect(isCollectionName('a/b')).toBe(false)
    expect(bytesToBase64(new Uint8Array(100000).fill(65)).length).toBe(Math.ceil(100000 / 3) * 4)
    expect(pickSemester(['WS2026', 'SS2026'], null)).toBe('WS2026')
    expect(pickSemester(['WS2026'], 'collections')).toBe('collections')
  })
})

const answer = { answer: 'See [p. 4].', provider: 'claude', depth: 'deep', digest: 'missing' } as const

describe('umberto claude column', () => {
  it('sends the depth, page and question; the selection only when present', async () => {
    const invoke = vi.fn().mockResolvedValue(answer)
    await ask(invoke as unknown as Invoke, { path: 'WS2026/Math/a.pdf', page: 3, selection: null, question: ' why? ', depth: 'deep' })
    expect(invoke).toHaveBeenCalledWith('umberto:ask', { path: 'WS2026/Math/a.pdf', page: 3, question: 'why?', depth: 'deep' })
  })
  it('the selection chip sends the selection', () => {
    expect(askPayload({ path: 'p', page: 2, selection: ' some text ', question: 'q', depth: 'normal' })).toEqual({ path: 'p', page: 2, selection: 'some text', question: 'q', depth: 'normal' })
  })
  it('splits [p. N] citations and leaves file citations as text', () => {
    expect(splitCitations('a [p. 4] b [slides.pdf p. 2]')).toEqual([
      { kind: 'text', text: 'a ' },
      { kind: 'page', page: 4, label: 'p. 4' },
      { kind: 'text', text: ' b [slides.pdf p. 2]' },
    ])
  })
  it('a [p. N] click calls onJump(N)', () => {
    const onJump = vi.fn()
    const tree = Markdown({ text: 'Look at [p. 4] and **bold [p. 7]**.', onJump }) as ReactElement
    const buttons: { props: { onClick: () => void; children: string } }[] = []
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) n.forEach(walk)
      else if (n && typeof n === 'object' && 'props' in n) {
        const el = n as { type: unknown; props: { children?: unknown; onClick?: () => void } }
        if (el.type === 'button') buttons.push(el as never)
        else walk(el.props.children)
      }
    }
    walk(tree)
    expect(buttons.map((b) => b.props.children)).toEqual(['p. 4', 'p. 7'])
    buttons[0]?.props.onClick()
    expect(onJump).toHaveBeenCalledWith(4)
    expect(renderToStaticMarkup(createElement(Markdown, { text: '<img src=x onerror=alert(1)>', onJump }))).not.toContain('<img')
  })
  it('shows the fallback and missing-digest lines in calm words', () => {
    expect(statusLines(true, 'missing')).toEqual(['Using backup model until Claude is back', 'Still reading this lecture. Answers get better in a few minutes.'])
    expect(statusLines(false, 'current')).toEqual([])
    const html = renderToStaticMarkup(createElement(StatusLines, { fallback: true, digest: null }))
    expect(html).toContain('Using backup model until Claude is back')
  })
  it('a lesson is fetched once, then served from the cache until regenerated', async () => {
    const invoke = vi.fn().mockResolvedValue({ markdown: '# L', made: '2026-12-10', provider: 'claude' })
    const lessons = createLessonCache(invoke as unknown as Invoke)
    await lessons.get('a.pdf')
    await lessons.get('a.pdf')
    expect(invoke).toHaveBeenCalledTimes(1)
    await lessons.get('a.pdf', true)
    expect(invoke).toHaveBeenLastCalledWith('umberto:lesson', { path: 'a.pdf', regenerate: true })
  })
})
