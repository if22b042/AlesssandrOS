import { mkdir, mkdtemp, readFile, rm, rmdir, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildLinks, extractWikiLinks, resolveWikiLink, searchNotes, suggestNotes, type FilippoNote } from '../../../src/shared/filippo'
import { cleanRelative, isEntryName, resolveExisting, resolveIn } from '../../../src/main/filippo/paths'
import { registerFilippo } from '../../../src/main/filippo/service'

let data: string
let project: string
beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'filippo-data-'))
  project = await mkdtemp(join(tmpdir(), 'filippo-proj-'))
})
afterEach(async () => {
  await rm(data, { recursive: true, force: true })
  await rm(project, { recursive: true, force: true })
})

type Fn = (payload: unknown) => Promise<unknown> | unknown
function setup() {
  const handlers = new Map<string, Fn>()
  const opened: string[] = []
  registerFilippo({
    handle: ((channel: string, fn: Fn) => void handlers.set(channel, fn)) as never,
    dataRoot: data,
    projects: async () => [{ id: 'p1', name: 'Site', folder: project }],
    openPath: async (p) => {
      opened.push(p)
      return ''
    },
    now: () => new Date('2026-11-27T10:00:00Z'),
  })
  const call = <T>(channel: string, payload?: unknown): Promise<T> => Promise.resolve(handlers.get(channel)?.(payload)) as Promise<T>
  return { call, opened }
}

describe('wiki links', () => {
  it('extracts names, aliases and headings, not code', () => {
    const text = 'See [[Alpha]] and [[beta|the second]] and [[Gamma#Part]].\n`[[inline]]`\n```\n[[fenced]]\n```\n[[ ]]'
    expect(extractWikiLinks(text).map((l) => [l.name, l.alias])).toEqual([
      ['Alpha', null],
      ['beta', 'the second'],
      ['Gamma', null],
    ])
  })
  const notes: FilippoNote[] = [
    { path: 'a/Alpha.md', name: 'Alpha' },
    { path: 'Alpha.md', name: 'Alpha' },
    { path: 'Beta.md', name: 'Beta' },
  ]
  it('resolves case-insensitively, shortest path first', () => {
    expect(resolveWikiLink('alpha', notes)).toBe('Alpha.md')
    expect(resolveWikiLink('a/alpha', notes)).toBe('a/Alpha.md')
    expect(resolveWikiLink('missing', notes)).toBeNull()
  })
  it('suggests by prefix before substring', () => {
    expect(suggestNotes('be', notes).map((n) => n.name)).toEqual(['Beta'])
    expect(suggestNotes('', notes).length).toBe(2)
  })
  it('builds edges and backlinks without self links or duplicates', () => {
    const texts: Record<string, string> = { 'a/Alpha.md': 'x [[Beta]] y [[Beta|again]] [[a/Alpha]]', 'Alpha.md': '', 'Beta.md': 'back to [[a/alpha]]' }
    const links = buildLinks(notes, (p) => texts[p] ?? '')
    expect(links.edges).toEqual([
      { from: 'a/Alpha.md', to: 'Beta.md' },
      { from: 'Beta.md', to: 'a/Alpha.md' },
    ])
    expect(links.backlinks['Beta.md']).toEqual([{ from: 'a/Alpha.md', excerpt: 'x [[Beta]] y [[Beta|again]] [[a/Alpha]]' }])
  })
  it('searches names before contents', () => {
    const hits = searchNotes(notes, (p) => (p === 'Beta.md' ? 'the alpha line' : ''), 'alpha')
    expect(hits.map((h) => [h.path, h.kind])).toEqual([
      ['a/Alpha.md', 'name'],
      ['Alpha.md', 'name'],
      ['Beta.md', 'content'],
    ])
  })
})

describe('path validation', () => {
  it('refuses anything that leaves the root or is hidden', () => {
    for (const bad of ['../x.md', 'a/../../x.md', '/etc/x.md', 'C:/x.md', 'a//b.md', 'a\\..\\..\\x.md', '.git/config', 'node_modules/x/y.md', 'a/\0b.md']) {
      expect(() => cleanRelative(bad)).toThrow()
    }
    expect(cleanRelative('')).toBe('')
    expect(cleanRelative('a\\b.md')).toBe('a/b.md')
    expect(resolveIn(data, 'a/b.md').startsWith(data)).toBe(true)
  })
  it('entry names', () => {
    expect(isEntryName('Notes 1.md')).toBe(true)
    for (const bad of ['', 'a:b', 'a/b', 'con', 'x.', 'node_modules', '..']) expect(isEntryName(bad)).toBe(false)
  })
  it('a link inside the root cannot lead out', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'filippo-out-'))
    try {
      await writeFile(join(outside, 'secret.md'), 'x')
      await symlink(outside, join(data, 'door'), 'junction')
      await expect(resolveExisting(data, 'door/secret.md')).rejects.toThrow()
    } finally {
      await rmdir(join(data, 'door')).catch(() => undefined)
      await rm(outside, { recursive: true, force: true })
    }
  })
})

describe('filippo service', () => {
  it('lists the data folder and project folders as roots', async () => {
    const { call } = setup()
    const roots = await call<{ id: string; kind: string }[]>('filippo:roots')
    expect(roots.map((r) => [r.id, r.kind])).toEqual([
      ['data', 'data'],
      ['p1', 'project'],
    ])
  })

  it('tree hides ignored folders, folders first', async () => {
    const { call } = setup()
    for (const d of ['node_modules', '.git', 'dist', '_trash', 'docs']) await mkdir(join(project, d))
    await writeFile(join(project, 'README.md'), '# hi')
    await writeFile(join(project, 'a.png'), 'x')
    const tree = await call<{ name: string; dir: boolean }[]>('filippo:tree', { root: 'p1', path: '' })
    expect(tree.map((e) => e.name)).toEqual(['docs', 'a.png', 'README.md'])
    await expect(call('filippo:tree', { root: 'p1', path: '.git' })).rejects.toThrow()
    await expect(call('filippo:tree', { root: 'p1', path: '..' })).rejects.toThrow()
    await expect(call('filippo:tree', { root: 'nope', path: '' })).rejects.toThrow('Unknown folder')
  })

  it('creates, reads, writes atomically, only markdown', async () => {
    const { call } = setup()
    await call('filippo:create', { root: 'data', path: 'notes', dir: true })
    await call('filippo:create', { root: 'data', path: 'notes/Idea.md', text: '# Idea' })
    expect(await call('filippo:read', { root: 'data', path: 'notes/Idea.md' })).toMatchObject({ text: '# Idea' })
    await call('filippo:write', { root: 'data', path: 'notes/Idea.md', text: 'changed' })
    expect(await readFile(join(data, 'notes', 'Idea.md'), 'utf8')).toBe('changed')
    await expect(call('filippo:create', { root: 'data', path: 'notes/Idea.md' })).rejects.toThrow('already exists')
    await expect(call('filippo:create', { root: 'data', path: 'notes/run.js' })).rejects.toThrow('.md')
    await writeFile(join(data, 'plain.txt'), 'x')
    await expect(call('filippo:write', { root: 'data', path: 'plain.txt', text: 'y' })).rejects.toThrow('Markdown')
    await expect(call('filippo:write', { root: 'data', path: 'missing.md', text: 'y' })).rejects.toThrow()
    await expect(call('filippo:write', { root: 'data', path: '../out.md', text: 'y' })).rejects.toThrow()
    await expect(call('filippo:read', { root: 'data', path: 'notes' })).rejects.toThrow()
  })

  it('renames within the root and keeps the md ending', async () => {
    const { call } = setup()
    await writeFile(join(data, 'a.md'), 'x')
    await mkdir(join(data, 'sub'))
    await call('filippo:rename', { root: 'data', from: 'a.md', to: 'sub/b.md' })
    expect((await stat(join(data, 'sub', 'b.md'))).isFile()).toBe(true)
    await expect(call('filippo:rename', { root: 'data', from: 'sub/b.md', to: 'sub/b.txt' })).rejects.toThrow('.md')
    await expect(call('filippo:rename', { root: 'data', from: 'sub', to: 'sub/in/sub' })).rejects.toThrow()
    await expect(call('filippo:rename', { root: 'data', from: 'sub/b.md', to: '../b.md' })).rejects.toThrow()
  })

  it('deletes to _trash in the data root, refuses in project roots', async () => {
    const { call } = setup()
    await writeFile(join(data, 'a.md'), 'one')
    await call('filippo:delete', { root: 'data', path: 'a.md' })
    expect(await readFile(join(data, '_trash', 'a.md'), 'utf8')).toBe('one')
    await writeFile(join(data, 'a.md'), 'two')
    await call('filippo:delete', { root: 'data', path: 'a.md' })
    expect(await readFile(join(data, '_trash', 'a.md'), 'utf8')).toBe('one')
    await writeFile(join(project, 'p.md'), 'keep')
    await expect(call('filippo:delete', { root: 'p1', path: 'p.md' })).rejects.toThrow('not deleted')
    expect(await readFile(join(project, 'p.md'), 'utf8')).toBe('keep')
    await expect(call('filippo:delete', { root: 'data', path: '' })).rejects.toThrow()
  })

  it('links index, backlinks and search', async () => {
    const { call } = setup()
    await writeFile(join(data, 'Alpha.md'), 'goes to [[Beta]]')
    await writeFile(join(data, 'Beta.md'), 'plain text about zebras')
    await mkdir(join(data, 'node_modules'))
    await writeFile(join(data, 'node_modules', 'Skip.md'), '[[Alpha]]')
    const links = await call<{ notes: unknown[]; edges: unknown[]; backlinks: Record<string, { from: string }[]> }>('filippo:links', { root: 'data' })
    expect(links.notes).toHaveLength(2)
    expect(links.edges).toEqual([{ from: 'Alpha.md', to: 'Beta.md' }])
    expect(links.backlinks['Beta.md']?.[0]?.from).toBe('Alpha.md')
    const hits = await call<{ path: string; kind: string }[]>('filippo:search', { root: 'data', query: 'zebra' })
    expect(hits).toMatchObject([{ path: 'Beta.md', kind: 'content' }])
    expect(await call('filippo:search', { root: 'data', query: '  ' })).toEqual([])
  })

  it('opens other files with the system app, not programs', async () => {
    const { call, opened } = setup()
    await writeFile(join(project, 'paper.pdf'), '%PDF')
    await writeFile(join(project, 'run.bat'), 'x')
    await call('filippo:open-external', { root: 'p1', path: 'paper.pdf' })
    expect(opened).toEqual([join(project, 'paper.pdf')])
    await expect(call('filippo:open-external', { root: 'p1', path: 'run.bat' })).rejects.toThrow()
  })
})
