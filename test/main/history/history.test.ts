import { vi } from 'vitest'
vi.setConfig({ testTimeout: 30_000 }) // real git under parallel load
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import { existsSync, readdirSync, readFileSync, readFileSync as readSync, statSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { selectKept } from '../../../src/main/history/backups'
import { createHistoryService, type GitHistoryService } from '../../../src/main/history/GitHistoryService'

let base: string
let root: string
let backups: string
let clock: Date
const services: GitHistoryService[] = []

const at = (iso: string): Date => new Date(iso)
const tick = (minutes: number): void => {
  clock = new Date(clock.getTime() + minutes * 60_000)
}
const git = (...args: string[]): string => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
const w = async (rel: string, text: string): Promise<void> => {
  await fs.mkdir(join(root, rel, '..'), { recursive: true })
  await fs.writeFile(join(root, rel), text)
}
const r = (rel: string): string => readFileSync(join(root, rel), 'utf8')
const count = (): number => Number(git('rev-list', '--count', 'HEAD'))
const sleep = (ms: number): Promise<void> => new Promise((res) => setTimeout(res, ms))

async function open(extra: { debounceMs?: number; store?: { watch: (l: () => void) => () => void }; targets?: string[] } = {}): Promise<GitHistoryService> {
  const s = await createHistoryService({
    root,
    device: 'test-pc',
    backupTargets: extra.targets ?? [backups],
    debounceMs: extra.debounceMs,
    now: () => clock,
    store: extra.store as never,
  })
  services.push(s)
  return s
}

beforeEach(async () => {
  base = await fs.mkdtemp(join(tmpdir(), 'aos-history-'))
  root = join(base, 'data')
  backups = join(base, 'backups')
  await fs.mkdir(root)
  clock = at('2026-11-20T10:00:00+01:00')
})

afterEach(async () => {
  for (const s of services.splice(0)) await s.close()
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5 })
})

describe('init', () => {
  it('creates the repo, .gitignore, .stignore and no remote', async () => {
    await w('goals/a.md', '---\ntitle: A\n---\n')
    await open()
    expect(existsSync(join(root, '.git'))).toBe(true)
    expect(r('.gitignore')).toContain('*.pdf')
    expect(r('.stignore').trim()).toBe('.git')
    expect(git('remote')).toBe('')
    expect(git('config', '--local', '--list')).not.toContain('user.') // never writes identity config
    expect(git('ls-files')).toContain('goals/a.md')
  })
})

describe('auto-commit', () => {
  it('batches writes inside the window into one commit with Device trailer', async () => {
    let fire: () => void = () => undefined
    const store = { watch: (l: () => void) => ((fire = l), () => undefined) }
    const h = await open({ debounceMs: 150, store })
    const before = count()
    await w('goals/a.md', '---\ntitle: Goal A\n---\n')
    fire()
    await w('goals/b.md', 'b')
    fire()
    await w('settings/s.md', 's')
    fire()
    await sleep(700)
    expect(count()).toBe(before + 1)
    expect(git('log', '-1', '--format=%s')).toBe('3 changes')
    const body = git('log', '-1', '--format=%b')
    expect(body).toContain('A goals/a.md')
    expect(body).toContain('A goals/b.md')
    expect(body.trim().split('\n').pop()).toBe('Device: test-pc')
    await h.close()
  })

  it('names a single change after area and title', async () => {
    const h = await open()
    await w('goals/a.md', '---\ntitle: "Half marathon"\n---\n')
    await h.commitPending('')
    expect(git('log', '-1', '--format=%s')).toBe('Orazio: added Half marathon')
    await w('alessandro/thoughts/2026-11-20.md', 'x')
    await h.commitPending('')
    expect(git('log', '-1', '--format=%s')).toBe('Alessandro: added 2026-11-20.md')
    await fs.rm(join(root, 'goals/a.md'))
    await h.commitPending('')
    expect(git('log', '-1', '--format=%s')).toBe('Orazio: removed a.md')
    expect(await h.commitPending('')).toBeNull()
  })
})

describe('file history and diff', () => {
  it('lists versions newest first including deletion, and diffs', async () => {
    const h = await open()
    await w('goals/a.md', 'one\n')
    const c1 = (await h.commitPending('v1'))!
    tick(5)
    await w('goals/a.md', 'two\n')
    const c2 = (await h.commitPending('v2'))!
    tick(5)
    await fs.rm(join(root, 'goals/a.md'))
    const c3 = (await h.commitPending('gone'))!
    const hist = await h.fileHistory('goals/a.md')
    expect(hist.map((e) => e.commit)).toEqual([c3, c2, c1])
    expect(hist.map((e) => e.reason)).toEqual(['gone', 'v2', 'v1'])
    expect(hist[0]!.time).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/)
    const d = await h.diff('goals/a.md', c1, c2)
    expect(d.patch).toContain('-one')
    expect(d.patch).toContain('+two')
    expect(await h.fileHistory('goals/none.md')).toEqual([])
  })
})

describe('restore', () => {
  it('restores a file, only grows history, and can be undone', async () => {
    const h = await open()
    await w('goals/a.md', 'v1')
    const c1 = (await h.commitPending('v1'))!
    tick(1)
    await w('goals/a.md', 'v2')
    const c2 = (await h.commitPending('v2'))!
    tick(1)
    await w('goals/a.md', 'v3 uncommitted')
    const n = count()
    const restored = await h.restoreFile('goals/a.md', c1)
    expect(r('goals/a.md')).toBe('v1')
    expect(restored).toBe(git('rev-parse', 'HEAD'))
    expect(git('log', '-1', '--format=%s')).toMatch(/^Restore: goals\/a\.md/)
    expect(count()).toBeGreaterThanOrEqual(n + 2)
    expect(git('rev-list', '--all')).toContain(c2)
    // uncommitted edit preserved in history
    expect(git('log', '--format=%s')).toContain('Before restore')
    const hist = await h.fileHistory('goals/a.md')
    const beforeRestore = hist.find((e) => e.reason === 'Before restore')!
    expect(git('show', `${beforeRestore.commit}:goals/a.md`)).toBe('v3 uncommitted')
    const n2 = count()
    tick(1)
    await h.restoreFile('goals/a.md', beforeRestore.commit)
    expect(r('goals/a.md')).toBe('v3 uncommitted')
    expect(count()).toBeGreaterThan(n2)
  })

  it('re-creates a deleted file and trashes a file that did not exist at the version', async () => {
    const h = await open()
    const root0 = git('rev-parse', 'HEAD')
    await w('goals/a.md', 'keep me')
    const c1 = (await h.commitPending('add'))!
    await fs.rm(join(root, 'goals/a.md'))
    await h.commitPending('del')
    await h.restoreFile('goals/a.md', c1)
    expect(r('goals/a.md')).toBe('keep me')
    await h.restoreFile('goals/a.md', root0)
    expect(existsSync(join(root, 'goals/a.md'))).toBe(false)
    expect(readFileSync(join(root, '_trash/goals/a.md'), 'utf8')).toBe('keep me')
  })

  it('restoreAt moves later files to _trash, reverts changes, preserves uncommitted edits', async () => {
    const h = await open()
    await w('goals/a.md', 'a1')
    await w('calendar/b.md', 'b1')
    await h.commitPending('t0')
    tick(60)
    const t = new Date(clock)
    tick(60)
    await w('goals/a.md', 'a2')
    await w('goals/new.md', 'n')
    await h.commitPending('later')
    tick(1)
    await w('calendar/b.md', 'b-uncommitted')
    const n = count()
    const id = await h.restoreAt('.', t.toISOString())
    expect(r('goals/a.md')).toBe('a1')
    expect(r('calendar/b.md')).toBe('b1')
    expect(existsSync(join(root, 'goals/new.md'))).toBe(false)
    expect(r('_trash/goals/new.md')).toBe('n')
    expect(id).toBe(git('rev-parse', 'HEAD'))
    expect(count()).toBeGreaterThanOrEqual(n + 2)
    const msgs = git('log', '--format=%s').split('\n')
    expect(msgs).toContain('Before restore')
    const before = git('log', '--format=%H %s').split('\n').find((l) => l.endsWith('Before restore'))!.split(' ')[0]!
    expect(git('show', `${before}:calendar/b.md`)).toBe('b-uncommitted')
  })

  it('restoreAt scoped to a folder leaves other folders alone', async () => {
    const h = await open()
    await w('goals/a.md', 'a1')
    await w('calendar/b.md', 'b1')
    await h.commitPending('t0')
    tick(60)
    const t = new Date(clock)
    tick(60)
    await w('goals/a.md', 'a2')
    await w('calendar/b.md', 'b2')
    await h.commitPending('later')
    await h.restoreAt('goals', t.toISOString())
    expect(r('goals/a.md')).toBe('a1')
    expect(r('calendar/b.md')).toBe('b2')
  })

  it('restoreAt rejects a time before the first commit and bad input', async () => {
    const h = await open()
    const n = count()
    await expect(h.restoreAt('.', '2020-01-01T00:00:00Z')).rejects.toThrow(/No version/)
    await expect(h.restoreAt('.', 'nonsense')).rejects.toThrow()
    await expect(h.restoreAt('../x', '2026-11-20T10:00:00Z')).rejects.toThrow()
    expect(count()).toBe(n)
    await expect(h.restoreFile('goals/a.md', 'zzzz')).rejects.toThrow()
    await expect(h.restoreFile('goals/a.md', 'deadbeefdeadbeef')).rejects.toThrow(/Unknown/)
    await expect(h.restoreFile('..\\a.md', git('rev-parse', 'HEAD'))).rejects.toThrow()
  })
})

describe('deletedFiles', () => {
  it('lists files deleted outside the app', async () => {
    const h = await open()
    await w('goals/a.md', 'a')
    await w('goals/b.md', 'b')
    await w('calendar/c.md', 'c')
    await h.commitPending('add')
    tick(1)
    await fs.rm(join(root, 'goals/a.md'))
    await fs.rm(join(root, 'calendar/c.md'))
    const all = await h.deletedFiles('.')
    expect(all.map((d) => d.path).sort()).toEqual(['calendar/c.md', 'goals/a.md'])
    expect(all[0]!.deletedIn).toBe(git('rev-parse', 'HEAD'))
    expect((await h.deletedFiles('goals')).map((d) => d.path)).toEqual(['goals/a.md'])
    // restoring removes it from the list
    const d = all.find((x) => x.path === 'goals/a.md')!
    await h.restoreFile('goals/a.md', git('rev-parse', `${d.deletedIn}^`))
    expect((await h.deletedFiles('goals')).length).toBe(0)
  })
})

describe('backups', () => {
  it('copies .git, writes manifest, and the backup is a usable repo', async () => {
    const h = await open()
    await w('goals/a.md', 'a')
    await w('uni/big.pdf', 'pdf')
    const info = await h.backupNow()
    expect(info.id).toMatch(/^AlessandrOS-backup-\d{8}-\d{6}$/)
    const dir = join(backups, info.id)
    expect(existsSync(join(dir, '.git'))).toBe(true)
    expect(execFileSync('git', ['-C', dir, 'log', '--format=%s'], { encoding: 'utf8' })).toContain('Orazio: added a.md')
    const clone = join(base, 'clone')
    execFileSync('git', ['clone', '--quiet', dir, clone])
    expect(readSync(join(clone, 'goals/a.md'), 'utf8')).toBe('a')
    const m = JSON.parse(readFileSync(join(dir, 'backup.json'), 'utf8')) as Record<string, unknown>
    expect(m['device']).toBe('test-pc')
    expect(m['head']).toBe(git('rev-parse', 'HEAD'))
    expect(m['time']).toMatch(/\+|-\d\d:\d\d$/)
    expect(existsSync(join(dir, 'uni/big.pdf'))).toBe(true)
    expect(m['fileCount']).toBe(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name !== 'backup.json').length)
    expect(await h.listBackups()).toEqual([info])
    expect(info.sizeBytes).toBe(m['sizeBytes'])
  })

  it('selectKept keeps 14 daily and 8 weekly', () => {
    const items: { id: string; time: string }[] = []
    for (let i = 0; i < 120; i++) {
      const d = new Date(Date.UTC(2026, 10, 20) - i * 86400000)
      items.push({ id: `b${i}`, time: `${d.toISOString().slice(0, 10)}T03:00:00+01:00` })
    }
    const keep = selectKept(items)
    for (let i = 0; i < 14; i++) expect(keep.has(`b${i}`)).toBe(true)
    // weekly: newest backup of each of the 8 most recent ISO weeks
    expect(keep.size).toBeGreaterThanOrEqual(14)
    expect(keep.size).toBeLessThanOrEqual(14 + 8)
    expect(keep.has('b119')).toBe(false)
  })

  it('rotates real backups and never deletes unknown folders', async () => {
    const h = await open()
    await w('goals/a.md', 'a')
    await fs.mkdir(join(backups, 'my-photos'), { recursive: true })
    await fs.writeFile(join(backups, 'my-photos', 'x.txt'), 'x')
    await fs.mkdir(join(backups, 'AlessandrOS-backup-20200101-000000'), { recursive: true }) // right name, no manifest
    clock = at('2026-09-01T03:00:00+02:00')
    const ids: string[] = []
    for (let i = 0; i < 60; i++) {
      ids.push((await h.backupNow()).id)
      tick(24 * 60)
    }
    const present = (await fs.readdir(backups)).filter((n) => n.startsWith('AlessandrOS-backup-'))
    const valid = (await h.listBackups()).map((b) => b.id)
    expect(valid.length).toBeLessThan(60)
    expect(valid.length).toBeGreaterThanOrEqual(14)
    expect(valid.length).toBeLessThanOrEqual(22)
    expect(valid).toContain(ids[59])
    expect(valid).toContain(ids[46]) // 14th newest day
    expect(valid).not.toContain(ids[0])
    expect(present).toContain('AlessandrOS-backup-20200101-000000')
    expect(existsSync(join(backups, 'my-photos', 'x.txt'))).toBe(true)
  }, 120_000)

  it('restoreBackup restores the backup state as a new commit and keeps the current state in history', async () => {
    const h = await open()
    await w('goals/a.md', 'a1')
    await w('goals/old.md', 'old')
    const info = await h.backupNow()
    tick(10)
    await w('goals/a.md', 'a2')
    await w('goals/newer.md', 'newer')
    await fs.rm(join(root, 'goals/old.md'))
    await h.commitPending('later')
    tick(1)
    await w('goals/a.md', 'a3-uncommitted')
    const n = count()
    const id = await h.restoreBackup(info.id)
    expect(id).toBe(git('rev-parse', 'HEAD'))
    expect(r('goals/a.md')).toBe('a1')
    expect(r('goals/old.md')).toBe('old')
    expect(existsSync(join(root, 'goals/newer.md'))).toBe(false)
    expect(r('_trash/goals/newer.md')).toBe('newer')
    expect(git('log', '-1', '--format=%s')).toBe(`Restore backup ${info.id}`)
    expect(count()).toBeGreaterThanOrEqual(n + 2)
    const before = git('log', '--format=%H %s').split('\n').find((l) => l.endsWith('Before restore'))!.split(' ')[0]!
    expect(git('show', `${before}:goals/a.md`)).toBe('a3-uncommitted')
    await expect(h.restoreBackup('../evil')).rejects.toThrow()
    await expect(h.restoreBackup('AlessandrOS-backup-19990101-000000')).rejects.toThrow(/not found/)
  })

  it('uses the default target next to the data folder', async () => {
    const h = await open({ targets: [] })
    const info = await h.backupNow()
    expect(existsSync(join(base, 'AlessandrOS-backups', info.id, 'backup.json'))).toBe(true)
  })
})

describe('ignored files', () => {
  it('does not track PDFs, tito jsonl or temp files; tracks uni markdown', async () => {
    const h = await open()
    await w('uni/notes.md', 'n')
    await w('uni/sub/deep.md', 'n')
    await w('uni/sub/a.pdf', 'p')
    await w('x.pdf', 'p')
    await w('tito/2026/11/day.jsonl', '{}')
    await w('tito/readme.md', 'tracked')
    await w('goals/.a.md.tmp-123', 't')
    await w('goals/a.md.tmp-123', 't')
    await w('goals/ok.md', 'ok')
    await h.commitPending('')
    const tracked = git('ls-files').split('\n')
    expect(tracked).toEqual(expect.arrayContaining(['uni/notes.md', 'uni/sub/deep.md', 'tito/readme.md', 'goals/ok.md', '.gitignore', '.stignore']))
    expect(tracked.filter((p) => /\.pdf$|\.jsonl$|tmp-/.test(p))).toEqual([])
  })

  it('versions every uni/study file (md and chat json) but not other uni json or PDFs', async () => {
    const h = await open()
    await w('uni/study/WS26/c1/digests/l1.md', 'd')
    await w('uni/study/WS26/c1/brief.md', 'b')
    await w('uni/study/WS26/c1/lessons/l1.md', 'l')
    await w('uni/study/WS26/c1/chats/reader.json', '{}')
    await w('uni/study/WS26/c1/chats/reader.corrupt-1.json', '{}')
    await w('uni/other.json', '{}')
    await w('uni/study/WS26/c1/lecture.pdf', 'p')
    await h.commitPending('')
    const tracked = git('ls-files').split('\n')
    expect(tracked).toEqual(
      expect.arrayContaining([
        'uni/study/WS26/c1/digests/l1.md',
        'uni/study/WS26/c1/brief.md',
        'uni/study/WS26/c1/lessons/l1.md',
        'uni/study/WS26/c1/chats/reader.json',
        'uni/study/WS26/c1/chats/reader.corrupt-1.json',
      ]),
    )
    expect(tracked).not.toContain('uni/other.json')
    expect(tracked).not.toContain('uni/study/WS26/c1/lecture.pdf')
  })

  it('adds the study json rule to a .gitignore made before it existed', async () => {
    await w('.gitignore', '*.pdf\ntito/**/*.jsonl\nuni/**\n!uni/**/\n!uni/**/*.md\n*.tmp-*\n.*.tmp-*\n')
    const h = await open()
    await w('uni/study/WS26/c1/chats/reader.json', '{}')
    await h.commitPending('')
    expect(git('ls-files').split('\n')).toContain('uni/study/WS26/c1/chats/reader.json')
  })
})

describe('integrity', () => {
  it('is ok on a healthy repo and reports a corrupted object', async () => {
    const h = await open()
    await w('goals/a.md', 'a')
    await h.commitPending('x')
    expect(await h.integrityCheck()).toEqual({ ok: true, problems: [] })
    const objDirs = readdirSync(join(root, '.git/objects')).filter((d) => d.length === 2)
    const dir = join(root, '.git/objects', objDirs[0]!)
    const file = join(dir, readdirSync(dir)[0]!)
    chmodSync(file, 0o666)
    await fs.writeFile(file, 'corrupt')
    const rep = await h.integrityCheck()
    expect(rep.ok).toBe(false)
    expect(rep.problems.length).toBeGreaterThan(0)
  })

  it('reports a stale lock and an old backup, but not a fresh lock', async () => {
    const h = await open()
    await w('goals/a.md', 'a')
    await h.backupNow()
    const lock = join(root, '.git/index.lock')
    await fs.writeFile(lock, '')
    expect((await h.integrityCheck()).problems.join()).not.toContain('index.lock')
    const old = new Date(Date.now() - 3600_000)
    await fs.utimes(lock, old, old)
    clock = new Date()
    expect((await h.integrityCheck()).problems.join()).toContain('index.lock')
    await fs.rm(lock)
    clock = new Date(Date.now() + 4 * 86400_000)
    expect((await h.integrityCheck()).problems.join()).toContain('older than 3 days')
    expect(statSync(root).isDirectory()).toBe(true)
  })
})

describe('code structure', () => {
  it('runs git only through execFile', () => {
    const dir = join(__dirname, '../../../src/main/history')
    const src = readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .join('\n')
    expect(src).not.toMatch(/(^|[^.\w])exec\(|\bexecSync\b|\bexecFileSync\b|\bspawn(Sync)?\b|shell:\s*true/)
    expect(src.match(/from 'node:child_process'/g)).toHaveLength(1)
    expect(src).toMatch(/import \{ execFile \} from 'node:child_process'/)
    expect(src).not.toMatch(/'config'/)
    expect(src).not.toMatch(/'push'|'remote'|'reset'|'rebase'|--force|prune=now/)
  })
})

describe('lastCommit', () => {
  it('returns the newest commit: the initial one on a fresh repo, then the latest change', async () => {
    const s = await open()
    const first = await s.lastCommit()
    expect(first).toMatchObject({ reason: 'Initial history', commit: git('rev-parse', 'HEAD') })
    expect(first?.time).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    await w('calendar/a.md', '---\ntitle: A\n---\n')
    const id = await s.commitPending('second')
    const last = await s.lastCommit()
    expect(last).toEqual({ commit: id, time: expect.any(String), reason: 'second' })
    expect(last?.commit).not.toBe(first?.commit)
  })
})
