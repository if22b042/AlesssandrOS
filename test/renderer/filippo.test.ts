import { describe, expect, it } from 'vitest'
import { applyCompletion, wikiTrigger } from '../../src/renderer/filippo/complete'
import { layoutGraph, MAX_GRAPH_NODES, pickGraph } from '../../src/renderer/filippo/graphLayout'
import { parseInline, parseMarkdown, safeHref } from '../../src/renderer/filippo/markdown'
import { ancestorsOf, formatFilippoHash, parentPath, parseFilippoRoute, targetPath } from '../../src/renderer/filippo/route'

describe('filippo route', () => {
  it('round-trips root and path with odd characters', () => {
    const hash = formatFilippoHash('p 1', 'Notes/Idea #1.md')
    expect(parseFilippoRoute(`#${hash}`)).toEqual({ root: 'p 1', path: 'Notes/Idea #1.md' })
    expect(parseFilippoRoute('#filippo')).toEqual({ root: null, path: '' })
    expect(parseFilippoRoute('#filippo/data')).toEqual({ root: 'data', path: '' })
    expect(parseFilippoRoute('#filippo/data/%E0%A4%A')).toEqual({ root: 'data', path: '' })
  })
  it('folders and new names', () => {
    expect(parentPath('a/b/c.md')).toBe('a/b')
    expect(parentPath('c.md')).toBe('')
    expect(ancestorsOf('a/b/c.md')).toEqual(['a', 'a/b'])
    expect(ancestorsOf('c.md')).toEqual([])
    expect(targetPath('Idea', 'notes', 'note')).toBe('notes/Idea.md')
    expect(targetPath('Idea.md', '', 'note')).toBe('Idea.md')
    expect(targetPath('Plan', 'x', 'folder')).toBe('x/Plan')
    expect(targetPath('New', 'x', 'rename', 'Old.md')).toBe('x/New.md')
    expect(targetPath('other/New', 'x', 'rename', 'Old.md')).toBe('other/New.md')
    expect(targetPath('  ', '', 'note')).toBeNull()
  })
})

describe('markdown', () => {
  it('parses headings, lists, quotes, code and rules', () => {
    const blocks = parseMarkdown('# Title\n\nSome *text* and **bold**.\n\n- one\n- [x] two\n  - nested\n\n1. a\n2. b\n\n> quoted\n> more\n\n```js\nlet a = <b>\n```\n\n---')
    expect(blocks.map((b) => b.t)).toEqual(['heading', 'para', 'list', 'list', 'quote', 'code', 'rule'])
    const list = blocks[2]
    expect(list?.t === 'list' && list.items.map((i) => [i.depth, i.checked])).toEqual([
      [0, null],
      [0, true],
      [1, null],
    ])
    expect(blocks[5]).toEqual({ t: 'code', lang: 'js', text: 'let a = <b>' })
  })
  it('front matter is its own block, only at the top', () => {
    expect(parseMarkdown('---\nid: 1\n---\nBody')[0]).toEqual({ t: 'front', text: 'id: 1' })
    expect(parseMarkdown('Body\n\n---\nx\n---')[0]?.t).toBe('para')
  })
  it('wiki links with alias and heading', () => {
    expect(parseInline('see [[Alpha]] and [[beta|the second]] and [[Gamma#Part]]')).toEqual([
      { t: 'text', text: 'see ' },
      { t: 'wiki', name: 'Alpha', label: 'Alpha' },
      { t: 'text', text: ' and ' },
      { t: 'wiki', name: 'beta', label: 'the second' },
      { t: 'text', text: ' and ' },
      { t: 'wiki', name: 'Gamma', label: 'Gamma#Part' },
    ])
  })
  it('keeps html as plain text and drops unsafe links', () => {
    expect(parseInline('<script>alert(1)</script> <img src=x onerror=y>')).toEqual([{ t: 'text', text: '<script>alert(1)</script> <img src=x onerror=y>' }])
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('JaVaScRiPt:alert(1)')).toBeNull()
    expect(safeHref('data:text/html,x')).toBeNull()
    expect(safeHref('//evil.example')).toBeNull()
    expect(safeHref('https://example.com/a')).toBe('https://example.com/a')
    expect(safeHref('notes/a.md')).toBe('notes/a.md')
    const unsafe = parseInline('[click](javascript:alert(1))')
    expect(unsafe.every((n) => n.t === 'text')).toBe(true)
    expect(parseInline('[ok](https://example.com)')).toEqual([{ t: 'link', href: 'https://example.com', children: [{ t: 'text', text: 'ok' }] }])
  })
  it('inline code protects its content', () => {
    expect(parseInline('`*not em*` and snake_case_name')).toEqual([
      { t: 'code', text: '*not em*' },
      { t: 'text', text: ' and snake_case_name' },
    ])
  })
  it('survives odd input', () => {
    expect(() => parseMarkdown('> '.repeat(50) + 'deep')).not.toThrow()
    expect(() => parseMarkdown('[[' + 'a'.repeat(5000))).not.toThrow()
    expect(parseMarkdown('')).toEqual([])
  })
})

describe('[[ autocomplete', () => {
  it('detects an open link before the caret', () => {
    expect(wikiTrigger('see [[Al', 8)).toEqual({ start: 6, prefix: 'Al' })
    expect(wikiTrigger('see [[', 6)).toEqual({ start: 6, prefix: '' })
    expect(wikiTrigger('see [[Alpha]] more', 18)).toBeNull()
    expect(wikiTrigger('see [[a|b', 9)).toBeNull()
    expect(wikiTrigger('see [[a\nb', 9)).toBeNull()
    expect(wikiTrigger('no link', 4)).toBeNull()
  })
  it('completes and closes the link', () => {
    const trigger = { start: 6, prefix: 'Al' }
    expect(applyCompletion('see [[Al', 8, trigger, 'Alpha')).toEqual({ text: 'see [[Alpha]]', caret: 13 })
    expect(applyCompletion('see [[Al]] x', 8, trigger, 'Alpha')).toEqual({ text: 'see [[Alpha]] x', caret: 13 })
  })
})

describe('graph', () => {
  const notes = Array.from({ length: 5 }, (_, i) => ({ path: `n${i}.md`, name: `n${i}` }))
  const edges = [
    { from: 'n0.md', to: 'n1.md' },
    { from: 'n0.md', to: 'n2.md' },
    { from: 'n1.md', to: 'n0.md' },
    { from: 'n3.md', to: 'gone.md' },
    { from: 'n2.md', to: 'n2.md' },
  ]
  it('keeps linked notes only, most connected first', () => {
    const picked = pickGraph(notes, edges)
    expect(picked.nodes.map((n) => [n.id, n.degree])).toEqual([
      ['n0.md', 3],
      ['n1.md', 2],
      ['n2.md', 1],
    ])
    expect(picked.edges).toHaveLength(3)
  })
  it('caps the node count', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ path: `m${i}.md`, name: `m${i}` }))
    const ring = many.map((n, i) => ({ from: n.path, to: many[(i + 1) % 400]?.path ?? '' }))
    expect(pickGraph(many, ring).nodes).toHaveLength(MAX_GRAPH_NODES)
  })
  it('lays out deterministically, inside the frame, without overlaps on the same spot', () => {
    const { nodes, edges: kept } = pickGraph(notes, edges)
    const a = layoutGraph(nodes, kept, 900, 600)
    const b = layoutGraph(nodes, kept, 900, 600)
    expect(a).toEqual(b)
    for (const p of a) {
      expect(p.x).toBeGreaterThanOrEqual(24)
      expect(p.x).toBeLessThanOrEqual(876)
      expect(p.y).toBeGreaterThanOrEqual(24)
      expect(p.y).toBeLessThanOrEqual(576)
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true)
    }
    expect(new Set(a.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)).size).toBe(a.length)
    expect(layoutGraph([], [], 900, 600)).toEqual([])
  })
  it('lays out 300 nodes quickly', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ path: `m${i}.md`, name: `m${i}` }))
    const ring = many.map((n, i) => ({ from: n.path, to: many[(i + 1) % 300]?.path ?? '' }))
    const { nodes, edges: kept } = pickGraph(many, ring)
    const started = Date.now()
    expect(layoutGraph(nodes, kept, 900, 600)).toHaveLength(300)
    expect(Date.now() - started).toBeLessThan(3000)
  })
})
