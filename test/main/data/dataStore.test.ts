import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import type { DataChange } from '../../../src/main/data/DataStore'
import { createDataStore, type FileDataStore } from '../../../src/main/data/FileDataStore'
import { TYPE_FOLDERS } from '../../../src/main/data/folders'
import type { EntityType } from '../../../src/shared/types'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const stamp = '2026-11-26T10:12+01:00'
const base = { created: stamp, updated: stamp, device: 'x' }

/** Synthetic entities (no id: the store generates one). */
const samples: Record<EntityType, Record<string, unknown>> = {
  block: {
    ...base,
    type: 'block',
    title: 'Run 8 km easy',
    start: '2026-12-01T07:00+01:00',
    end: '2026-12-01T07:50+01:00',
    goal: 'half-marathon-2027',
    kind: 'training',
    outdoor: true,
    source: 'plan',
    status: 'planned',
  },
  milestone: { ...base, type: 'milestone', title: 'Exam', date: '2027-02-10' },
  goal: { ...base, type: 'goal', title: 'Half marathon', colour: 'goal-4', goalType: 'athletic', startDate: '2026-11-01' },
  'recurring-task': { ...base, type: 'recurring-task', title: 'Water plants', interval: { unit: 'days', n: 3 }, lastReset: stamp },
  constraint: { ...base, type: 'constraint', label: 'Sleep', weekdays: [1, 2, 3], startTime: '23:00', endTime: '07:00', kind: 'sleep' },
  thought: { ...base, type: 'thought', date: '2026-11-26', thoughts: ['a', 'b'] },
  review: { ...base, type: 'review', kind: 'daily', rangeStart: '2026-11-25', rangeEnd: '2026-11-25', private: true },
  feedback: { ...base, type: 'feedback', target: 'schedule', text: 'Mornings are too early', private: true },
  command: { ...base, type: 'command', raw: 'move run to 18:00' },
  'mail-day': {
    ...base,
    type: 'mail-day',
    date: '2026-12-01',
    items: [{ account: 'gmail', messageId: '<a@b>', from: 'Example', subject: 'Hello', date: '2026-12-01T08:00+01:00', summary: 'A test mail.', importance: 'normal' }],
    private: true,
  },
  workout: {
    ...base,
    type: 'workout',
    sport: 'running',
    title: 'Intervals 6x1 km',
    start: '2026-12-02T07:00+01:00',
    sets: [],
    splits: [
      { distanceKm: 1, durationSec: 270, kind: 'work' },
      { distanceKm: 0.4, durationSec: 150, kind: 'recovery' },
    ],
    private: true,
  },
  suggestion: { ...base, type: 'suggestion', kind: 'todo', reason: 'Because', payload: { a: 1 }, state: 'pending' },
  plan: { ...base, type: 'plan', kind: 'study', goalId: 'g1', milestoneId: 'm1', createdBlocks: [], status: 'preview' },
  'quiz-card': {
    ...base,
    type: 'quiz-card',
    pdfPath: 'WS2026/algorithms/slides.pdf',
    page: 3,
    question: 'What is the worst case of quicksort?',
    answer: 'Quadratic time',
    ease: 2.5,
    intervalDays: 0,
    due: '2026-12-01',
    history: [],
  },
  'video-pick': {
    ...base,
    type: 'video-pick',
    goalId: 'g1',
    week: '2026-11-23',
    title: 'Intro to carbon chains',
    channel: 'Example Channel',
    url: 'https://example.com/watch?v=1',
    why: 'Covers the basics',
  },
  settings: { ...base, type: 'settings', autostart: false, escapeHotkey: 'Escape', timeZone: 'Europe/Zurich', localModel: 'm', titoExclude: [] },
}

let root: string
let store: FileDataStore
let clock: Date
const stores: FileDataStore[] = []

async function open(opts: { watch?: boolean } = {}): Promise<FileDataStore> {
  const s = await createDataStore({ root, device: 'test-pc', now: () => clock, watch: opts.watch ?? false })
  stores.push(s)
  return s
}

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'aos-data-'))
  clock = new Date('2026-11-26T10:00:00Z')
  store = await open()
})

afterEach(async () => {
  await Promise.all(stores.splice(0).map((s) => s.close()))
  await fs.rm(root, { recursive: true, force: true })
})

const put = (type: EntityType, extra: Record<string, unknown> = {}, body = '') =>
  store.write({ frontmatter: { ...samples[type], ...extra } as never, body } as never) as Promise<{
    frontmatter: Record<string, unknown>
    body: string
    path: string
  }>

describe('write and read', () => {
  it.each(Object.keys(samples) as EntityType[])('round-trips %s', async (type) => {
    const written = await put(type, {}, 'Body äöü 🙂\nline 2\n')
    const id = written.frontmatter['id'] as string
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    expect(written.path.startsWith(`${TYPE_FOLDERS[type]}/`)).toBe(true)
    expect(written.frontmatter['device']).toBe('test-pc')
    const read = await store.read(type, id)
    expect(read).toEqual(written)
    expect(read?.body).toBe('Body äöü 🙂\nline 2\n')
    // survives a restart of the index
    const again = await open()
    expect(await again.read(type, id)).toEqual(written)
  })

  it('keeps created and changes updated on update', async () => {
    const first = await put('milestone')
    clock = new Date('2026-11-27T12:30:00Z')
    const second = await put('milestone', { id: first.frontmatter['id'], title: 'Exam moved', created: '2000-01-01T00:00+00:00' })
    expect(second.frontmatter['created']).toBe(first.frontmatter['created'])
    expect(second.frontmatter['updated']).not.toBe(first.frontmatter['updated'])
    expect(second.frontmatter['device']).toBe('test-pc')
    expect(second.path).toBe(first.path)
  })

  it('writes LF, UTF-8 without BOM, key order id/type/title first', async () => {
    const w = await put('block', {}, 'x\r\ny')
    const buf = await fs.readFile(join(root, w.path))
    expect(buf[0]).toBe(0x2d) // '-', no BOM
    const text = buf.toString('utf8')
    expect(text).not.toContain('\r')
    expect(text.split('\n').slice(0, 4)).toEqual(['---', expect.stringMatching(/^id: /), 'type: block', 'title: Run 8 km easy'])
  })

  it('rejects invalid input with the zod issues', async () => {
    await expect(put('block', { start: 'nope' })).rejects.toThrow(/start/)
    await expect(put('milestone', { date: '2027-02-31' })).rejects.toThrow(/date/)
    expect(await store.list('block')).toEqual([])
  })
})

describe('unknown keys', () => {
  it('survive a later write through the store', async () => {
    const w = await put('goal')
    const abs = join(root, w.path)
    const text = await fs.readFile(abs, 'utf8')
    await fs.writeFile(abs, text.replace('\n---\n', '\nobsidian_tag: keep me\n---\n'))
    const idx = await open()
    const read = await idx.read('goal', w.frontmatter['id'] as string)
    expect(read?.frontmatter).toMatchObject({ obsidian_tag: 'keep me' })
    // caller does not know the key; the store still keeps it
    await idx.write({ frontmatter: { ...samples['goal'], id: w.frontmatter['id'], title: 'Renamed' } as never, body: '' } as never)
    expect(await fs.readFile(abs, 'utf8')).toContain('obsidian_tag: keep me')
  })
})

describe('crash safety', () => {
  it('ignores leftover temp files and removes them on rebuildIndex', async () => {
    const w = await put('block')
    const tmp = join(root, TYPE_FOLDERS.block, '.broken.md.tmp-abcd1234')
    await fs.writeFile(tmp, 'partial garbage')
    expect(await store.list('block')).toHaveLength(1)
    await store.rebuildIndex()
    await expect(fs.stat(tmp)).rejects.toThrow()
    expect(await store.list('block')).toHaveLength(1)
    expect(store.problems()).toEqual([])
    expect(w.path).toBeTruthy()
  })

  it('an interrupted write (temp written, no rename) leaves the old file intact', async () => {
    const w = await put('block', {}, 'original')
    const abs = join(root, w.path)
    const before = await fs.readFile(abs, 'utf8')
    await fs.writeFile(join(root, TYPE_FOLDERS.block, `.${w.path.split('/').pop()}.tmp-dead`), '---\nid: partial')
    expect(await fs.readFile(abs, 'utf8')).toBe(before)
    const idx = await open()
    expect((await idx.read('block', w.frontmatter['id'] as string))?.body).toBe('original')
    expect(idx.problems()).toEqual([])
  })
})

describe('reading', () => {
  it('reads CRLF files with umlauts and emoji', async () => {
    const id = ulid()
    const text = `---\r\nid: ${id}\r\ntype: milestone\r\ntitle: Prüfung 🎓 ñ\r\ndate: 2027-02-10\r\ncreated: ${stamp}\r\nupdated: ${stamp}\r\ndevice: laptop\r\n---\r\nZeile eins\r\nZeile zwei\r\n`
    await fs.mkdir(join(root, TYPE_FOLDERS.milestone), { recursive: true })
    await fs.writeFile(join(root, TYPE_FOLDERS.milestone, 'pruefung.md'), text, 'utf8')
    await store.rebuildIndex()
    const read = await store.read('milestone', id)
    expect(read?.frontmatter.title).toBe('Prüfung 🎓 ñ')
    expect(read?.body).toBe('Zeile eins\nZeile zwei\n')
  })

  it('skips invalid files, reports them, and does not throw', async () => {
    const dir = join(root, TYPE_FOLDERS.block)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(join(dir, 'nofront.md'), 'just text')
    await fs.writeFile(join(dir, 'badyaml.md'), '---\nid: [unclosed\n---\n')
    await fs.writeFile(join(dir, 'invalid.md'), `---\nid: ${ulid()}\ntype: block\ntitle: T\n---\n`)
    await fs.writeFile(join(dir, 'unterminated.md'), '---\nid: x\n')
    await put('block')
    await store.rebuildIndex()
    expect(await store.list('block')).toHaveLength(1)
    const problems = store.problems()
    expect(problems.map((p) => p.path).sort()).toEqual(
      ['nofront', 'badyaml', 'invalid', 'unterminated'].map((n) => `calendar/blocks/${n}.md`).sort(),
    )
    expect(problems.every((p) => p.reason.length > 0)).toBe(true)
  })
})

describe('delete', () => {
  it('moves to _trash, never twice onto the same file, and drops it from list()', async () => {
    const a = await put('thought')
    const trashA = await store.delete('thought', a.frontmatter['id'] as string)
    expect(trashA).toBe(`_trash/${a.path}`)
    await fs.stat(join(root, trashA))
    // same path again (thought file name = date)
    const b = await put('thought')
    expect(b.path).toBe(a.path)
    const trashB = await store.delete('thought', b.frontmatter['id'] as string)
    expect(trashB).not.toBe(trashA)
    await fs.stat(join(root, trashB))
    await fs.stat(join(root, trashA))
    expect(await store.list('thought')).toEqual([])
    await expect(store.delete('thought', a.frontmatter['id'] as string)).rejects.toThrow()
  })
})

describe('path checks', () => {
  it.each([
    ['../x.md', 'calendar/blocks/../../x.md'],
    ['absolute', join(tmpdir(), 'x.md')],
    ['unix absolute', '/etc/x.md'],
    ['backslash traversal', 'calendar\\blocks\\..\\..\\x.md'],
    ['wrong type folder', 'goals/x.md'],
    ['subfolder', 'calendar/blocks/sub/x.md'],
    ['not md', 'calendar/blocks/x.txt'],
    ['hidden', 'calendar/blocks/.x.md'],
  ])('rejects %s', async (_name, path) => {
    await expect(store.write({ frontmatter: samples['block'] as never, body: '', path } as never)).rejects.toThrow(/Invalid path/)
    expect(await fs.readdir(root)).toEqual([])
  })

  it('accepts a valid explicit path', async () => {
    const w = await store.write({ frontmatter: samples['block'] as never, body: '', path: 'calendar/blocks/custom.md' } as never)
    expect(w.path).toBe('calendar/blocks/custom.md')
  })
})

describe('watcher', () => {
  it('reports exactly one change for an external edit and for the store own write', async () => {
    const ws = await open({ watch: true })
    const changes: DataChange[] = []
    ws.watch((c) => changes.push(c))

    const own = await ws.write({ frontmatter: samples['milestone'] as never, body: '' } as never)
    await sleep(1000)
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ kind: 'added', type: 'milestone', path: own.path })

    changes.length = 0
    const id = ulid()
    const rel = `${TYPE_FOLDERS.goal}/hand-made.md`
    await fs.mkdir(join(root, TYPE_FOLDERS.goal), { recursive: true })
    await fs.writeFile(
      join(root, rel),
      `---\nid: ${id}\ntype: goal\ntitle: By hand\ncolour: goal-2\ngoalType: personal\nstartDate: 2026-11-01\ncreated: ${stamp}\nupdated: ${stamp}\ndevice: laptop\n---\n`,
    )
    await sleep(1000)
    expect(changes).toEqual([{ kind: 'added', type: 'goal', id, path: rel }])
    expect((await ws.read('goal', id))?.frontmatter.title).toBe('By hand')

    changes.length = 0
    const text = await fs.readFile(join(root, rel), 'utf8')
    await fs.writeFile(join(root, rel), text.replace('By hand', 'Edited in Obsidian'))
    await sleep(1000)
    expect(changes).toEqual([{ kind: 'changed', type: 'goal', id, path: rel }])
    expect((await ws.read('goal', id))?.frontmatter.title).toBe('Edited in Obsidian')

    changes.length = 0
    await fs.rm(join(root, rel))
    await sleep(1000)
    expect(changes).toEqual([{ kind: 'removed', type: 'goal', id, path: rel }])
    expect(await ws.read('goal', id)).toBeNull()
  })

  it('does not report the store own update or delete twice', async () => {
    const ws = await open({ watch: true })
    const changes: DataChange[] = []
    ws.watch((c) => changes.push(c))
    const w = await ws.write({ frontmatter: samples['goal'] as never, body: '' } as never)
    clock = new Date('2026-11-27T10:00:00Z')
    await ws.write({ frontmatter: { ...w.frontmatter, title: 'Again' } as never, body: 'b' } as never)
    await ws.delete('goal', w.frontmatter.id)
    await sleep(1000)
    expect(changes.map((c) => c.kind)).toEqual(['added', 'changed', 'removed'])
  })
})

describe('file names', () => {
  it('follow the naming rules and stay unchanged when the title changes', async () => {
    const b = await put('block', { title: 'Lauf: 8 km — Übung!' })
    const id = b.frontmatter['id'] as string
    expect(b.path).toBe(`calendar/blocks/lauf-8-km-ubung-${id.slice(-6).toLowerCase()}.md`)
    const renamed = await put('block', { id, title: 'Something else entirely' })
    expect(renamed.path).toBe(b.path)
    expect((await put('thought')).path).toBe('alessandro/thoughts/2026-11-26.md')
    expect((await put('settings')).path).toBe('settings/settings.md')
    const emoji = await put('block', { title: '🙂🙂' })
    expect(emoji.path).toMatch(/^calendar\/blocks\/block-[0-9a-z]{6}\.md$/)
    const long = await put('goal', { title: 'a'.repeat(100) })
    expect(long.path.split('/').pop()).toBe(`${'a'.repeat(40)}-${(long.frontmatter['id'] as string).slice(-6).toLowerCase()}.md`)
    const lab = await put('constraint')
    expect(lab.path).toMatch(/^calendar\/constraints\/sleep-/)
  })

  it('suffixes collisions with -2, -3', async () => {
    const a = await put('thought', { date: '2026-11-30' })
    const b = await put('thought', { date: '2026-11-30' })
    const c = await put('thought', { date: '2026-11-30' })
    expect([a.path, b.path, c.path]).toEqual([
      'alessandro/thoughts/2026-11-30.md',
      'alessandro/thoughts/2026-11-30-2.md',
      'alessandro/thoughts/2026-11-30-3.md',
    ])
  })
})

describe('list filters', () => {
  it('filters blocks by from/to, where and ids, sorted ascending', async () => {
    const mk = (title: string, start: string, goal?: string) =>
      put('block', { title, start, end: start.replace(/T\d\d/, 'T23'), ...(goal ? { goal } : { goal: undefined }) })
    const c = await mk('c', '2026-12-03T09:00+01:00', 'g2')
    const a = await mk('a', '2026-12-01T09:00+01:00', 'g1')
    const b = await mk('b', '2026-12-02T09:00+01:00', 'g1')
    const titles = async (f?: Parameters<typeof store.list>[1]) => (await store.list('block', f)).map((x) => x.frontmatter.title)
    expect(await titles()).toEqual(['a', 'b', 'c'])
    expect(await titles({ from: '2026-12-02', to: '2026-12-02' })).toEqual(['b'])
    expect(await titles({ from: '2026-12-02T09:00+01:00' })).toEqual(['b', 'c'])
    expect(await titles({ to: '2026-12-01T09:00+01:00' })).toEqual(['a'])
    expect(await titles({ where: { goal: 'g1' } })).toEqual(['a', 'b'])
    expect(await titles({ where: { goal: 'g1', outdoor: true } })).toEqual(['a', 'b'])
    expect(await titles({ where: { goal: 'g1', outdoor: false } })).toEqual([])
    expect(await titles({ ids: [c.frontmatter['id'] as string, a.frontmatter['id'] as string] })).toEqual(['a', 'c'])
    expect(await titles({ ids: [b.frontmatter['id'] as string], where: { goal: 'g2' } })).toEqual([])
  })

  it('filters thoughts by their date', async () => {
    await put('thought', { date: '2026-11-24' })
    const mid = await put('thought', { date: '2026-11-25' })
    await put('thought', { date: '2026-11-26' })
    const got = await store.list('thought', { from: '2026-11-25', to: '2026-11-25' })
    expect(got.map((t) => t.frontmatter.id)).toEqual([mid.frontmatter['id']])
    expect(await store.list('thought', { from: '2026-11-25' })).toHaveLength(2)
    expect(await store.list('thought', { where: { date: '2026-11-24' } })).toHaveLength(1)
  })
})

describe.skipIf(process.env['AOS_SKIP_PERF'] === '1')('performance', () => {
  it('rebuilds an index of 5,000 files in under 5 s', async () => {
    const dir = join(root, TYPE_FOLDERS.block)
    await fs.mkdir(dir, { recursive: true })
    const day = (i: number): string => `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`
    for (let i = 0; i < 5000; i += 250) {
      await Promise.all(
        Array.from({ length: 250 }, (_, k) => {
          const n = i + k
          const id = `01JDXK2V8M${String(n).padStart(16, '0').replace(/\d/g, (d) => 'ABCDEFGHJK'[Number(d)] ?? 'A')}`
          const text = `---\nid: ${id}\ntype: block\ntitle: Synthetic ${n}\nstart: ${day(n)}T07:00+01:00\nend: ${day(n)}T08:00+01:00\nkind: study\noutdoor: false\nsource: manual\nstatus: planned\ncreated: ${stamp}\nupdated: ${stamp}\ndevice: perf\n---\nBody ${n}\n`
          return fs.writeFile(join(dir, `synthetic-${n}.md`), text)
        }),
      )
    }
    const t0 = performance.now()
    await store.rebuildIndex()
    const ms = performance.now() - t0
    expect(store.problems()).toEqual([])
    expect(await store.list('block')).toHaveLength(5000)
    expect(ms).toBeLessThan(5000)
  }, 60_000)
})
