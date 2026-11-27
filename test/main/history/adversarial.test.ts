/**
 * Planner (Opus) adversarial audit of B2: tries to break restore. Synthetic data, temp dirs, real git.
 */
import { vi } from 'vitest'
vi.setConfig({ testTimeout: 60_000 }) // real git under parallel load
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHistoryService, type GitHistoryService } from '../../../src/main/history/GitHistoryService'

let base: string
let root: string
let clock: Date
const services: GitHistoryService[] = []
const tick = (minutes: number): void => {
  clock = new Date(clock.getTime() + minutes * 60_000)
}
const git = (...args: string[]): string => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
const count = (): number => Number(git('rev-list', '--count', 'HEAD'))
const w = async (rel: string, text: string | Buffer): Promise<void> => {
  await fs.mkdir(join(root, rel, '..'), { recursive: true })
  await fs.writeFile(join(root, rel), text)
}

async function open(): Promise<GitHistoryService> {
  const s = await createHistoryService({ root, device: 'audit-pc', backupTargets: [join(base, 'b')], now: () => clock })
  services.push(s)
  return s
}

beforeEach(async () => {
  base = await fs.mkdtemp(join(tmpdir(), 'aos-adv-'))
  root = join(base, 'data')
  await fs.mkdir(root)
  clock = new Date('2026-11-20T10:00:00+01:00')
})
afterEach(async () => {
  for (const s of services.splice(0)) await s.close()
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5 })
})

describe('B2 adversarial audit', () => {
  it('handles file names with spaces, umlauts, brackets and glob characters', async () => {
    const h = await open()
    const rel = 'goals/Laufen [Halbmarathon] {x} Ü (2027).md' // '*' and '?' are not valid on Windows
    await w(rel, 'v1')
    await w('goals/Laufen H {x} Ü (2027).md', 'decoy')
    const c1 = (await h.commitPending('v1'))!
    tick(1)
    await w(rel, 'v2')
    await h.commitPending('v2')
    tick(1)
    await h.restoreFile(rel, c1)
    expect(readFileSync(join(root, rel), 'utf8')).toBe('v1')
    expect(readFileSync(join(root, 'goals/Laufen H {x} Ü (2027).md'), 'utf8')).toBe('decoy')
    expect((await h.fileHistory(rel)).length).toBeGreaterThanOrEqual(3)
  })

  it('rejects path tricks on every path-taking method', async () => {
    const h = await open()
    await w('goals/a.md', 'x')
    const c = (await h.commitPending('x'))!
    for (const bad of ['../outside.md', '..\\outside.md', 'C:\\Windows\\win.ini', '/etc/passwd', 'goals/../../x.md', '.git/config']) {
      await expect(h.restoreFile(bad, c)).rejects.toThrow()
      await expect(h.fileHistory(bad)).rejects.toThrow()
    }
    await expect(h.restoreAt('../', clock.toISOString())).rejects.toThrow()
    expect(existsSync(join(base, 'outside.md'))).toBe(false)
  })

  it('rejects commit ids that are options or ranges', async () => {
    const h = await open()
    await w('goals/a.md', 'x')
    await h.commitPending('x')
    for (const bad of ['--output=/tmp/x', 'HEAD~1..HEAD', '-p', 'HEAD;rm']) {
      await expect(h.restoreFile('goals/a.md', bad)).rejects.toThrow()
    }
  })

  it('can undo a whole-folder restoreAt, bringing back the files it trashed', async () => {
    const h = await open()
    await w('goals/old.md', 'old')
    await h.commitPending('t0')
    const t0 = clock.toISOString()
    tick(10)
    await w('goals/new1.md', 'new1')
    await w('alessandro/thoughts/2026-11-21.md', 'thought')
    await w('goals/old.md', 'old changed')
    await h.commitPending('t1')
    tick(10)
    const before = count()
    await h.restoreAt('.', t0)
    expect(existsSync(join(root, 'goals/new1.md'))).toBe(false)
    expect(readFileSync(join(root, 'goals/old.md'), 'utf8')).toBe('old')
    // Undo: restore to the moment just before the restore.
    tick(10)
    const beforeRestore = git('log', '--format=%H %s').split('\n').find((l) => l.includes('Before restore') || l.endsWith(' t1'))!
    const sha = beforeRestore.split(' ')[0]!
    const tUndo = git('show', '-s', '--format=%cI', sha)
    await h.restoreAt('.', tUndo)
    expect(readFileSync(join(root, 'goals/new1.md'), 'utf8')).toBe('new1')
    expect(readFileSync(join(root, 'alessandro/thoughts/2026-11-21.md'), 'utf8')).toBe('thought')
    expect(readFileSync(join(root, 'goals/old.md'), 'utf8')).toBe('old changed')
    expect(count()).toBeGreaterThan(before)
  })

  it('restores bytes exactly (CRLF, BOM, no trailing newline)', async () => {
    const h = await open()
    const original = Buffer.from('\uFEFF---\r\nid: x\r\n---\r\nBody ü 😀', 'utf8')
    await w('goals/bytes.md', original)
    const c = (await h.commitPending('bytes'))!
    tick(1)
    await w('goals/bytes.md', 'changed')
    await h.commitPending('changed')
    tick(1)
    await h.restoreFile('goals/bytes.md', c)
    expect(Buffer.compare(await fs.readFile(join(root, 'goals/bytes.md')), original)).toBe(0)
  })

  it('serialises concurrent operations without index.lock errors and never loses history', async () => {
    const h = await open()
    await w('goals/a.md', 'v0')
    const c0 = (await h.commitPending('v0'))!
    const ops: Promise<unknown>[] = []
    for (let i = 1; i <= 8; i++) {
      ops.push(w(`goals/f${i}.md`, `f${i}`).then(() => h.commitPending(`f${i}`)))
      if (i % 3 === 0) ops.push(h.restoreFile('goals/a.md', c0))
    }
    await Promise.all(ops)
    for (let i = 1; i <= 8; i++) expect(git('log', '--all', '--format=%H', '--', `goals/f${i}.md`)).not.toBe('')
    expect((await h.integrityCheck()).ok).toBe(true)
  }, 60_000)
})
