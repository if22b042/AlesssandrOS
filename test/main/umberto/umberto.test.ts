import { mkdir, mkdtemp, readFile, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CHANNELS } from '../../../src/shared/ipc/channels'
import { badgeFor, listCourseFiles, listCourses } from '../../../src/main/umberto/courses'
import { newNoteId, parseNotes, serializeNotes } from '../../../src/main/umberto/notes'
import { MAX_FILE_BYTES, notesPathFor, parseCourseId, resolveExistingInUni, resolveInUni, safeUploadName } from '../../../src/main/umberto/paths'
import { checkUpload, registerUmberto } from '../../../src/main/umberto/service'
import { StateStore, validPosition } from '../../../src/main/umberto/store'
import type { PdfNote } from '../../../src/main/umberto/types'

let root: string
const NOW = new Date('2026-11-26T10:00:00Z')
const pdfBytes = Buffer.from('%PDF-1.7\n%test\n')
const b64 = (b: Buffer): string => b.toString('base64')

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'umberto-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

type Fn = (payload: unknown) => Promise<unknown> | unknown
function setup() {
  const handlers = new Map<string, Fn>()
  const opened: string[] = []
  registerUmberto({
    handle: ((channel: string, fn: Fn) => void handlers.set(channel, fn)) as never,
    dataRoot: root,
    openPath: async (p) => {
      opened.push(p)
      return ''
    },
    now: () => NOW,
  })
  const call = <T>(channel: string, payload?: unknown): Promise<T> => Promise.resolve(handlers.get(channel)?.(payload)) as Promise<T>
  return { call, opened }
}

async function seedCourse(): Promise<void> {
  const dir = join(root, 'uni', 'WS2026', 'algorithms')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'slides.pdf'), pdfBytes)
  await writeFile(join(dir, 'old.pdf'), pdfBytes)
  await writeFile(join(dir, '.moodle.json'), JSON.stringify({ files: { 'https://m/1': { name: 'slides.pdf', timemodified: 1 }, 'https://m/2': { name: 'old.pdf', timemodified: 1, removed: true } } }))
}

describe('path validation', () => {
  it('accepts paths inside uni and tolerates a leading uni/', () => {
    expect(resolveInUni(root, 'WS2026/a/b.pdf')).toBe(join(root, 'uni', 'WS2026', 'a', 'b.pdf'))
    expect(resolveInUni(root, 'uni/WS2026/a/b.pdf')).toBe(join(root, 'uni', 'WS2026', 'a', 'b.pdf'))
  })
  it.each(['../secret.txt', 'WS2026/../../x', '/etc/passwd', 'C:\\Windows\\win.ini', 'C:/x', '..\\x', 'a//b', './a', '', 'a\0b', '..'])('rejects %j', (p) => {
    expect(() => resolveInUni(root, p)).toThrow()
  })
  it('rejects non-strings', () => {
    expect(() => resolveInUni(root, 42)).toThrow()
    expect(() => resolveInUni(root, undefined)).toThrow()
  })
  it('rejects a link that leads out of uni', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'umberto-out-'))
    try {
      await writeFile(join(outside, 'x.pdf'), pdfBytes)
      await mkdir(join(root, 'uni'), { recursive: true })
      try {
        await symlink(outside, join(root, 'uni', 'link'), 'junction')
      } catch {
        return // links not allowed here
      }
      await expect(resolveExistingInUni(root, 'link/x.pdf')).rejects.toThrow('outside')
    } finally {
      await unlink(join(root, 'uni', 'link')).catch(() => rm(join(root, 'uni', 'link'), { recursive: false, force: true }).catch(() => undefined))
      await rm(outside, { recursive: true, force: true })
    }
  })
  it('read-file refuses escapes through the channel', async () => {
    await seedCourse()
    const { call } = setup()
    await expect(call(CHANNELS.umberto.readFile, { path: '../../etc/passwd' })).rejects.toThrow()
    await expect(call(CHANNELS.umberto.readFile, { path: 'WS2026/algorithms/missing.pdf' })).rejects.toThrow('not found')
    const bytes = await call<Uint8Array>(CHANNELS.umberto.readFile, { path: 'WS2026/algorithms/slides.pdf' })
    expect(Buffer.from(bytes).toString()).toContain('%PDF')
  })
  it('validates course ids and file names', () => {
    expect(parseCourseId('WS2026/algorithms')).toEqual({ semester: 'WS2026', name: 'algorithms', collection: false })
    expect(parseCourseId('collections/Exam prep')).toMatchObject({ collection: true })
    for (const bad of ['..', 'a/../b', 'a/b/c', 'notes/x', '/a', 'a/.hidden', 'collections/..', 42]) expect(() => parseCourseId(bad)).toThrow()
    expect(safeUploadName('..\\..\\evil:name?.pdf')).toBe('evil_name_.pdf')
    expect(() => safeUploadName('...')).toThrow()
  })
  it('maps a pdf to its notes file', () => {
    expect(notesPathFor('WS2026/algorithms/slides.pdf')).toBe('notes/WS2026/algorithms/slides.md')
    expect(notesPathFor('collections/prep/a.b.pdf')).toBe('notes/collections/prep/a.b.md')
  })
})

describe('notes file', () => {
  const sample: PdfNote[] = [
    { id: 'nb', page: 5, body: 'Second thought' },
    { id: 'na', page: 2, quote: 'Big-O: "n log n" & <b>more</b>\nsecond line', body: '- a\n- b\n\nWith *markdown* and `code`' },
    { id: 'nc', page: 2, body: '' , quote: '> already quoted' },
  ]
  it('round-trips anchors, quotes with special characters and markdown', () => {
    const parsed = parseNotes(serializeNotes('WS2026/a/slides.pdf', sample))
    expect(parsed).toEqual([sample[1], sample[2], sample[0]])
  })
  it('writes readable Markdown with one heading per anchor', () => {
    const text = serializeNotes('WS2026/a/slides.pdf', sample)
    expect(text).toContain('# slides')
    expect(text.match(/^## p\. \d+$/gm)).toEqual(['## p. 2', '## p. 2', '## p. 5'])
    expect(text).toContain('> Big-O: "n log n" & <b>more</b>\n> second line')
  })
  it('escapes bodies that look like headings or quotes', () => {
    const tricky: PdfNote[] = [
      { id: 'n1', page: 1, body: '## p. 9\nmore\n\\## p. 4' },
      { id: 'n2', page: 1, quote: 'q', body: '> not a quote' },
      { id: 'n3', page: 2, body: '\\> starts with slash' },
    ]
    expect(parseNotes(serializeNotes('a/b/c.pdf', tricky))).toEqual(tricky)
  })
  it('reads hand-edited files without ids and with CRLF', () => {
    const parsed = parseNotes('# t\r\n\r\n## p. 7\r\n> quoted\r\n\r\nbody text\r\n')
    expect(parsed).toEqual([{ id: 'n-1', page: 7, quote: 'quoted', body: 'body text' }])
  })
  it('makes distinct ids', () => {
    expect(newNoteId(() => 0.123, () => 1)).not.toBe(newNoteId(() => 0.456, () => 1))
  })
  it('stores through the channels: save, edit, delete (file removed when empty)', async () => {
    await seedCourse()
    const { call } = setup()
    const path = 'WS2026/algorithms/slides.pdf'
    let notes = await call<PdfNote[]>(CHANNELS.umberto.noteSave, { path, note: { page: 3, quote: 'a "q"', body: 'hello' } })
    expect(notes).toHaveLength(1)
    const id = notes[0]?.id ?? ''
    notes = await call<PdfNote[]>(CHANNELS.umberto.noteSave, { path, note: { id, page: 3, body: 'edited' } })
    expect(notes).toEqual([{ id, page: 3, body: 'edited' }])
    const file = join(root, 'uni', 'notes', 'WS2026', 'algorithms', 'slides.md')
    expect(await readFile(file, 'utf8')).toContain('## p. 3')
    expect(await call<PdfNote[]>(CHANNELS.umberto.notes, { path })).toEqual(notes)
    notes = await call<PdfNote[]>(CHANNELS.umberto.noteDelete, { path, id })
    expect(notes).toEqual([])
    await expect(stat(file)).rejects.toThrow()
    await expect(call(CHANNELS.umberto.noteSave, { path: 'WS2026/algorithms/nope.txt', note: { page: 1, body: 'x' } })).rejects.toThrow()
  })
  it('keeps two quick saves', async () => {
    await seedCourse()
    const { call } = setup()
    const path = 'WS2026/algorithms/slides.pdf'
    await Promise.all([1, 2, 3].map((page) => call(CHANNELS.umberto.noteSave, { path, note: { page, body: `n${page}` } })))
    expect(await call<PdfNote[]>(CHANNELS.umberto.notes, { path })).toHaveLength(3)
  })
})

describe('position store', () => {
  it('remembers the last page and zoom, and survives a broken file', async () => {
    await seedCourse()
    const { call } = setup()
    const path = 'WS2026/algorithms/slides.pdf'
    expect(await call(CHANNELS.umberto.position, { path })).toEqual({ page: 1 })
    await call(CHANNELS.umberto.position, { path, page: 12, zoom: 1.5 })
    expect(await call(CHANNELS.umberto.position, { path })).toEqual({ page: 12, zoom: 1.5 })
    await writeFile(join(root, 'uni', '.umberto.json'), '{ not json')
    expect(await call(CHANNELS.umberto.position, { path })).toEqual({ page: 1 })
  })
  it('clamps nonsense', () => {
    expect(validPosition(0, 99)).toEqual({ page: 1 })
    expect(validPosition(3.5, 1)).toEqual({ page: 1, zoom: 1 })
    expect(validPosition(7, NaN)).toEqual({ page: 7 })
  })
  it('serialises concurrent updates', async () => {
    const store = new StateStore(join(root, 'uni'))
    await Promise.all([1, 2, 3, 4].map((n) => store.update((s) => void (s.positions[`f${n}`] = { page: n }))))
    expect(Object.keys((await store.read()).positions)).toHaveLength(4)
  })
})

describe('adding files', () => {
  it('checks type and size', () => {
    expect(checkUpload('a.pdf', b64(pdfBytes)).name).toBe('a.pdf')
    expect(checkUpload('pic.PNG', b64(Buffer.from([1, 2, 3]))).name).toBe('pic.PNG')
    expect(() => checkUpload('run.exe', b64(Buffer.from('x')))).toThrow('Only PDF')
    expect(checkUpload('course.zip', b64(Buffer.from('PK\x03\x04rest'))).name).toBe('course.zip')
    expect(() => checkUpload('course.zip', b64(Buffer.from('not zip')))).toThrow('not a zip')
    expect(() => checkUpload('fake.pdf', b64(Buffer.from('hello')))).toThrow('not a PDF')
    expect(() => checkUpload('empty.txt', '')).toThrow('empty')
    const tooBig = 'A'.repeat(Math.ceil(((MAX_FILE_BYTES + 10) * 4) / 3))
    expect(() => checkUpload('big.pdf', tooBig)).toThrow('100 MB')
  })
  it('writes into the course folder, never overwrites, and can create a collection', async () => {
    await seedCourse()
    const { call } = setup()
    const first = await call<{ path: string }>(CHANNELS.umberto.addFiles, { course: 'WS2026/algorithms', name: 'slides.pdf', base64: b64(pdfBytes) })
    expect(first.path).toBe('WS2026/algorithms/slides (2).pdf')
    expect((await readFile(join(root, 'uni', 'WS2026', 'algorithms', 'slides.pdf'))).equals(pdfBytes)).toBe(true)
    const col = await call<{ path: string }>(CHANNELS.umberto.addFiles, { course: 'collections/Exam prep', name: 'x.txt', base64: b64(Buffer.from('hi')) })
    expect(col.path).toBe('collections/Exam prep/x.txt')
    await expect(call(CHANNELS.umberto.addFiles, { course: 'WS2026/nonexistent', name: 'a.pdf', base64: b64(pdfBytes) })).rejects.toThrow('not found')
    await expect(call(CHANNELS.umberto.addFiles, { course: '../..', name: 'a.pdf', base64: b64(pdfBytes) })).rejects.toThrow()
    await expect(call(CHANNELS.umberto.addFiles, { course: 'WS2026/algorithms', name: '../../evil.pdf', base64: b64(pdfBytes) })).resolves.toMatchObject({ name: 'evil.pdf' })
    await expect(stat(join(root, 'evil.pdf'))).rejects.toThrow()
  })
})

describe('course listing', () => {
  it('lists semesters newest first, courses, and collections', async () => {
    await seedCourse()
    await mkdir(join(root, 'uni', 'SS2026', 'math'), { recursive: true })
    await mkdir(join(root, 'uni', 'notes', 'WS2026'), { recursive: true })
    await mkdir(join(root, 'uni', 'collections', 'prep'), { recursive: true })
    const res = await listCourses(root, { positions: {}, seen: {} }, NOW)
    expect(res.semesters.map((s) => s.semester)).toEqual(['WS2026', 'SS2026'])
    expect(res.semesters[0]?.courses).toEqual([{ id: 'WS2026/algorithms', semester: 'WS2026', name: 'algorithms', files: 1, fresh: 1 }])
    expect(res.collections.map((c) => c.name)).toEqual(['prep'])
  })
  it('does not list the study folder as a semester', async () => {
    await seedCourse()
    await mkdir(join(root, 'uni', 'study', 'WS2026', 'algorithms'), { recursive: true })
    const res = await listCourses(root, { positions: {}, seen: {} }, NOW)
    expect(res.semesters.map((s) => s.semester)).toEqual(['WS2026'])
  })
  it('lists files with manifest flags, notes and badges', async () => {
    await seedCourse()
    await mkdir(join(root, 'uni', 'notes', 'WS2026', 'algorithms'), { recursive: true })
    await writeFile(join(root, 'uni', 'notes', 'WS2026', 'algorithms', 'slides.md'), '## p. 1\n')
    await writeFile(join(root, 'uni', 'WS2026', 'algorithms', 'mine.txt'), 'x')
    await writeFile(join(root, 'uni', 'WS2026', 'algorithms', 'x.bin'), 'x')
    const files = await listCourseFiles(root, 'WS2026/algorithms', { positions: {}, seen: {} }, new Date())
    const by = Object.fromEntries(files.map((f) => [f.name, f]))
    expect(Object.keys(by).sort()).toEqual(['mine.txt', 'old.pdf', 'slides.pdf', 'x.bin'])
    expect(by['slides.pdf']).toMatchObject({ kind: 'pdf', fromMoodle: true, removed: false, notes: 1, badge: 'new', path: 'WS2026/algorithms/slides.pdf' })
    expect(by['old.pdf']).toMatchObject({ removed: true })
    expect(by['mine.txt']).toMatchObject({ kind: 'text', fromMoodle: false })
    expect(by['x.bin']).toMatchObject({ kind: 'other' })
  })
  it('badges: new, updated, none', () => {
    const day = 24 * 3600 * 1000
    expect(badgeFor(NOW.getTime() - day, undefined, NOW.getTime())).toBe('new')
    expect(badgeFor(NOW.getTime() - 30 * day, undefined, NOW.getTime())).toBeNull()
    expect(badgeFor(2000, 1000, NOW.getTime())).toBe('updated')
    expect(badgeFor(1000, 1000, NOW.getTime())).toBeNull()
  })
  it('opening a file clears its badge', async () => {
    await seedCourse()
    const { call } = setup()
    const path = 'WS2026/algorithms/slides.pdf'
    await call(CHANNELS.umberto.readFile, { path })
    const files = await call<{ name: string; badge: string | null }[]>(CHANNELS.umberto.files, { course: 'WS2026/algorithms' })
    expect(files.find((f) => f.name === 'slides.pdf')?.badge).toBeNull()
  })
  it('skips a folder with an invalid course name instead of failing the list', async () => {
    await seedCourse()
    await mkdir(join(root, 'uni', 'WS2022', 'x'.repeat(88)), { recursive: true })
    const res = await listCourses(root, { positions: {}, seen: {} }, NOW)
    expect(res.semesters.map((s) => s.semester)).toEqual(['WS2026', 'WS2022'])
    expect(res.semesters[1]?.courses).toEqual([])
  })
  it('an empty uni folder is an empty list', async () => {
    expect(await listCourses(root, { positions: {}, seen: {} }, NOW)).toEqual({ semesters: [], collections: [] })
  })
  it('opens a file externally only inside uni', async () => {
    await seedCourse()
    const { call, opened } = setup()
    await call(CHANNELS.umberto.openExternal, { path: 'WS2026/algorithms/slides.pdf' })
    expect(opened).toHaveLength(1)
    await expect(call(CHANNELS.umberto.openExternal, { path: '../x' })).rejects.toThrow()
  })
})
