import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findConflicts, originalOf, resolveConflict } from '../../../src/main/wiring/conflicts'

let root: string
const w = async (rel: string, text: string): Promise<void> => {
  await fs.mkdir(join(root, rel, '..'), { recursive: true })
  await fs.writeFile(join(root, rel), text)
}
const exists = (rel: string): Promise<boolean> => fs.stat(join(root, rel)).then(() => true, () => false)

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'aos-conflicts-'))
})
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 })
})

const C = 'notes/a.sync-conflict-20261120-101500-ABCDEFG.md'

describe('originalOf', () => {
  it('maps conflict names to originals', () => {
    expect(originalOf(C)).toBe('notes/a.md')
    expect(originalOf('x.sync-conflict-20261120-101500-ABCDEFG')).toBe('x')
    expect(originalOf('x.sync-conflict-20261120-101500.json')).toBe('x.json')
    expect(originalOf('notes/a.md')).toBeNull()
  })
})

describe('findConflicts', () => {
  it('finds conflicts with both sides, skipping .git and _trash', async () => {
    await w('notes/a.md', 'mine\n')
    await w(C, 'theirs\n')
    await w('b.sync-conflict-20261120-101500-ABCDEFG.pdf', 'bin')
    await w('_trash/old.sync-conflict-20261120-101500-ABCDEFG.md', 'x')
    await w('.git/z.sync-conflict-20261120-101500-ABCDEFG.md', 'x')
    const found = await findConflicts(root)
    expect(found.map((f) => f.conflictPath)).toEqual(['b.sync-conflict-20261120-101500-ABCDEFG.pdf', C])
    const text = found.find((f) => f.conflictPath === C)!
    expect(text).toMatchObject({ originalPath: 'notes/a.md', originalExists: true, originalText: 'mine\n', conflictText: 'theirs\n' })
    const pdf = found[0]!
    expect(pdf).toMatchObject({ originalExists: false, conflictText: null })
  })

  it('returns nothing for a clean folder', async () => {
    await w('a.md', 'x')
    expect(await findConflicts(root)).toEqual([])
  })
})

describe('resolveConflict', () => {
  it('keep conflict: the original goes to _trash and the conflict takes its name', async () => {
    await w('notes/a.md', 'mine\n')
    await w(C, 'theirs\n')
    await resolveConflict(root, C, 'conflict', () => new Date(1000))
    expect(await fs.readFile(join(root, 'notes/a.md'), 'utf8')).toBe('theirs\n')
    expect(await fs.readFile(join(root, '_trash/notes/a.md'), 'utf8')).toBe('mine\n')
    expect(await exists(C)).toBe(false)
  })

  it('keep original: the conflict file goes to _trash', async () => {
    await w('notes/a.md', 'mine\n')
    await w(C, 'theirs\n')
    await resolveConflict(root, C, 'original')
    expect(await fs.readFile(join(root, 'notes/a.md'), 'utf8')).toBe('mine\n')
    expect(await fs.readFile(join(root, `_trash/${C}`), 'utf8')).toBe('theirs\n')
  })

  it('never overwrites an earlier trash file', async () => {
    await w('notes/a.md', 'mine\n')
    await w(C, 'theirs\n')
    await w('_trash/notes/a.md', 'older trash\n')
    await resolveConflict(root, C, 'conflict', () => new Date(5))
    expect(await fs.readFile(join(root, '_trash/notes/a.md'), 'utf8')).toBe('older trash\n')
    expect(await fs.readFile(join(root, '_trash/notes/a-5.md'), 'utf8')).toBe('mine\n')
  })

  it('refuses non-conflict files and path escapes', async () => {
    await w('a.md', 'x')
    await expect(resolveConflict(root, 'a.md', 'original')).rejects.toThrow(/not a sync conflict/)
    await expect(resolveConflict(root, '../a.sync-conflict-20261120-101500-ABCDEFG.md', 'original')).rejects.toThrow(/Invalid path/)
  })
})
