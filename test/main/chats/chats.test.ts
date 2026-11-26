import { mkdtempSync, mkdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import * as realFs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import {
  ChatOrg,
  decodeFolderName,
  groupByProject,
  isWorktreePath,
  nodeChatFs,
  projectOf,
  resumeCommand,
  scanSessions,
  searchChats,
} from '../../../src/main/chats/index'
import type { ChatDirent, ChatFs, ChatSession } from '../../../src/main/chats/index'

// ---- synthetic in-memory fs (read-only surface, real Dirent-style methods) ----
function memFs(tree: Record<string, Record<string, string>>): ChatFs & { reads: string[] } {
  const reads: string[] = []
  const ent = (name: string, dir: boolean): ChatDirent => ({
    name,
    isDirectory: () => dir,
    isFile: () => !dir,
  })
  return {
    reads,
    readdir(path: string): Promise<ChatDirent[]> {
      if (path === 'root') return Promise.resolve(Object.keys(tree).map((n) => ent(n, true)))
      const folder = tree[path.replace(/^root[\\/]/, '')]
      if (!folder) return Promise.reject(new Error('ENOENT'))
      return Promise.resolve(Object.keys(folder).map((n) => ent(n, false)))
    },
    async *lines(path: string): AsyncGenerator<string> {
      reads.push(path)
      const m = /^root[\\/]([^\\/]+)[\\/](.+)$/.exec(path)
      const text = m ? tree[m[1] as string]?.[m[2] as string] : undefined
      if (text === undefined) throw new Error('ENOENT')
      for (const l of text.split(/\r?\n/)) yield l
    },
  }
}

const j = (o: unknown): string => JSON.stringify(o)
const user = (text: unknown, extra: Record<string, unknown> = {}): string =>
  j({ type: 'user', timestamp: '2026-01-01T10:00:00Z', cwd: 'A:\\Documents\\Proj', message: { role: 'user', content: text }, ...extra })
const asst = (ts = '2026-01-01T10:01:00Z'): string =>
  j({ type: 'assistant', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } })

async function scanOne(lines: string[], folder = 'A--Documents-Proj'): Promise<ChatSession> {
  const fs = memFs({ [folder]: { 'abc.jsonl': lines.join('\n') } })
  const r = await scanSessions('root', fs)
  expect(r).toHaveLength(1)
  return r[0] as ChatSession
}

describe('decodeFolderName (fallback heuristic)', () => {
  it('decodes a Documents project with spaces', () => {
    expect(decodeFolderName('A--Documents-CV-Project')).toBe('A:\\Documents\\CV Project')
  })
  it('decodes other drives and plain names', () => {
    expect(decodeFolderName('C--Code-Tool')).toBe('C:\\Code\\Tool')
    expect(decodeFolderName('C--Foo-Bar')).toBe('C:\\Foo\\Bar')
    expect(decodeFolderName('some-thing')).toBe('some thing')
    expect(decodeFolderName('')).toBe('')
  })
  it('is only used when no line has cwd', async () => {
    const noCwd = await scanOne([j({ type: 'assistant', timestamp: '2026-01-01T10:00:00Z' })])
    expect(noCwd.cwd).toBe('A:\\Documents\\Proj')
    const withCwd = await scanOne([user('hi', { cwd: 'D:\\Else\\Where' })])
    expect(withCwd.cwd).toBe('D:\\Else\\Where')
  })
})

describe('worktree detection and folding', () => {
  it('detects only the two documented patterns', () => {
    expect(isWorktreePath('A:\\Documents\\Repo\\.claude\\worktrees\\feat')).toBe(true)
    expect(isWorktreePath('A:\\Documents\\Claude\\worktrees\\Proj\\feat')).toBe(true)
    expect(isWorktreePath('A:\\Documents\\Repo\\.claude\\worktrees\\feat\\src\\x')).toBe(true)
    expect(isWorktreePath('A:\\Documents\\Claude\\worktrees')).toBe(false)
    expect(isWorktreePath('A:\\Documents\\Claude\\notes\\worktrees\\x')).toBe(false)
    expect(isWorktreePath('A:\\Claude Stuff\\worktrees\\x\\y')).toBe(false)
    expect(isWorktreePath('A:\\Documents\\Proj')).toBe(false)
  })
  it('folds <repo>\\.claude\\worktrees\\<name>', () => {
    expect(projectOf('A:\\Documents\\Repo\\.claude\\worktrees\\feat')).toBe('A:\\Documents\\Repo')
  })
  it('folds subfolders inside a worktree', () => {
    expect(projectOf('A:\\Documents\\Repo\\.claude\\worktrees\\feat\\src\\deep')).toBe('A:\\Documents\\Repo')
    expect(projectOf('A:\\Documents\\Claude\\worktrees\\Proj\\feat\\src', ['A:\\Documents\\Proj'])).toBe('A:\\Documents\\Proj')
  })
  it('maps Claude\\worktrees\\<Project>\\<name> to the known project, else the bare name', () => {
    const wt = 'A:\\Documents\\Claude\\worktrees\\Proj\\feat'
    expect(projectOf(wt, ['A:\\Documents\\Proj'])).toBe('A:\\Documents\\Proj')
    expect(projectOf(wt, ['a:\\documents\\proj'])).toBe('a:\\documents\\proj')
    expect(projectOf(wt, ['D:\\Other\\Proj'])).toBe('D:\\Other\\Proj')
    expect(projectOf(wt)).toBe('Proj')
  })
  it('is case-insensitive and tolerant of forward slashes', () => {
    expect(projectOf('a:/documents/repo/.CLAUDE/worktrees/x')).toBe('a:\\documents\\repo')
  })
  it('known set uses only non-worktree cwds', async () => {
    const fs = memFs({
      'A--w': { 'w.jsonl': user('x', { cwd: 'A:\\Documents\\Claude\\worktrees\\Proj\\feat' }) },
      'A--p': { 'p.jsonl': user('y', { cwd: 'A:\\Documents\\Proj' }) },
      'A--q': { 'q.jsonl': user('z', { cwd: 'A:\\Documents\\Other\\.claude\\worktrees\\a' }) },
    })
    const r = await scanSessions('root', fs)
    const byId = Object.fromEntries(r.map((s) => [s.id, s]))
    expect(byId.w?.project).toBe('A:\\Documents\\Proj')
    expect(byId.w?.isWorktree).toBe(true)
    expect(byId.p?.isWorktree).toBe(false)
    expect(byId.q?.project).toBe('A:\\Documents\\Other')
  })
})

describe('scanSessions: parsing', () => {
  it('reads fields, count, branch and summary', async () => {
    const s = await scanOne([
      user('hello world', { gitBranch: 'main' }),
      asst('2026-01-01T10:05:00Z'),
      j({ type: 'summary', summary: 'A summary' }),
      j({ type: 'queue-operation' }),
    ])
    expect(s.id).toBe('abc')
    expect(s.cwd).toBe('A:\\Documents\\Proj')
    expect(s.firstUserText).toBe('hello world')
    expect(s.messageCount).toBe(2)
    expect(s.gitBranch).toBe('main')
    expect(s.summaryLine).toBe('A summary')
    expect(s.startedAt).toBe('2026-01-01T10:00:00Z')
    expect(s.lastAt).toBe('2026-01-01T10:05:00Z')
    expect(s.isWorktree).toBe(false)
  })
  it('skips malformed lines, blanks and non-objects', async () => {
    const s = await scanOne(['{broken', '', '[1,2]', '42', 'null', user('ok'), '{"type":"user"'])
    expect(s.firstUserText).toBe('ok')
    expect(s.messageCount).toBe(1)
  })
  it('strips a leading BOM', async () => {
    const s = await scanOne(['\uFEFF' + user('bom ok')])
    expect(s.firstUserText).toBe('bom ok')
  })
  it('handles CRLF line endings', async () => {
    const fs = memFs({ f: { 'a.jsonl': [user('crlf'), asst()].join('\r\n') } })
    const [s] = await scanSessions('root', fs)
    expect(s?.messageCount).toBe(2)
  })
  it('skips isMeta and isSidechain lines for text and count', async () => {
    const s = await scanOne([
      user('meta text', { isMeta: true }),
      user('side text', { isSidechain: true }),
      j({ type: 'assistant', isSidechain: true, timestamp: '2026-01-01T10:00:00Z' }),
      user('real text'),
      asst(),
    ])
    expect(s.firstUserText).toBe('real text')
    expect(s.messageCount).toBe(2)
  })
  it('uses only text blocks and ignores tool_result blocks', async () => {
    const s = await scanOne([
      user([{ type: 'tool_result', content: 'secret tool output', tool_use_id: 't' }]),
      user([
        { type: 'tool_result', content: 'ignored' },
        { type: 'image', source: {} },
        { type: 'text', text: 'the question' },
      ]),
    ])
    expect(s.firstUserText).toBe('the question')
    expect(s.messageCount).toBe(1)
  })
  it.each(['<system-reminder>x', '<local-command-caveat>x', '<command-name>/x', '<command-message>x', '<local-command-stdout>x'])(
    'falls through noise starting with %s',
    async (noise) => {
      const s = await scanOne([user(noise), user([{ type: 'text', text: '  ' + noise }]), user('actual prompt')])
      expect(s.firstUserText).toBe('actual prompt')
      expect(s.messageCount).toBe(1)
    },
  )
  it('does not drop text that merely mentions a tag', async () => {
    const s = await scanOne([user('what is a <system-reminder> tag?')])
    expect(s.firstUserText).toBe('what is a <system-reminder> tag?')
  })
  it('caps the first user text at 200 chars without splitting a surrogate pair', async () => {
    const long = await scanOne([user('x'.repeat(500))])
    expect(long.firstUserText).toHaveLength(200)
    const emoji = await scanOne([user('x'.repeat(199) + '\u{1F600}')])
    expect(emoji.firstUserText).toBe('x'.repeat(199))
  })
  it('tolerates missing or invalid timestamps', async () => {
    const s = await scanOne([j({ type: 'user', cwd: 'A:\\P', message: { content: 'a' } }), user('b', { timestamp: 'nonsense' })])
    expect(s.messageCount).toBe(2)
    expect(s.startedAt).toBe('nonsense')
  })
  it('ignores non-jsonl files and unreadable folders; a failing file keeps partial data', async () => {
    const fs = memFs({ 'A--x': { 'n.txt': 'x', 'a.jsonl': user('keep') } })
    const r = await scanSessions('root', fs)
    expect(r.map((s) => s.id)).toEqual(['a'])
    const broken: ChatFs = { readdir: () => Promise.reject(new Error('x')), lines: fs.lines.bind(fs) }
    expect(await scanSessions('root', broken)).toEqual([])
  })
  it('never calls anything but readdir and lines (read-only surface)', async () => {
    const fs = memFs({ f: { 'a.jsonl': user('x') } })
    expect(Object.keys(fs).sort()).toEqual(['lines', 'readdir', 'reads'])
  })
})

describe('grouping and sorting', () => {
  const mk = (id: string, project: string, lastAt: string): ChatSession => ({
    id, file: id, cwd: project, project, isWorktree: false, startedAt: lastAt, lastAt, messageCount: 1, firstUserText: '',
  })
  it('orders groups and sessions by last activity, newest first', () => {
    const g = groupByProject([
      mk('a1', 'A:\\A', '2026-01-01T00:00:00Z'),
      mk('b1', 'A:\\B', '2026-03-01T00:00:00Z'),
      mk('a2', 'A:\\A', '2026-02-01T00:00:00Z'),
    ])
    expect(g.map((x) => x.project)).toEqual(['A:\\B', 'A:\\A'])
    expect(g[1]?.sessions.map((s) => s.id)).toEqual(['a2', 'a1'])
  })
  it('sorts sessions with missing timestamps last without NaN trouble', () => {
    const g = groupByProject([mk('x', 'A:\\A', ''), mk('y', 'A:\\A', '2026-01-01T00:00:00Z'), mk('z', 'A:\\A', 'bad')])
    expect(g[0]?.sessions[0]?.id).toBe('y')
    expect(g).toHaveLength(1)
  })
  it('groups Windows paths case-insensitively, keeping a display casing', () => {
    const g = groupByProject([mk('a', 'A:\\Documents\\Proj', '2026-01-02T00:00:00Z'), mk('b', 'a:\\documents\\proj', '2026-01-01T00:00:00Z')])
    expect(g).toHaveLength(1)
    expect(g[0]?.project).toBe('A:\\Documents\\Proj')
  })
  it('unifies casing across scanned sessions', async () => {
    const fs = memFs({
      one: { 'a.jsonl': user('x', { cwd: 'A:\\Documents\\Proj' }) },
      two: { 'b.jsonl': user('y', { cwd: 'a:\\documents\\proj' }) },
    })
    const r = await scanSessions('root', fs)
    expect(groupByProject(r)).toHaveLength(1)
    expect(new Set(r.map((s) => s.project)).size).toBe(1)
  })
})

describe('ChatOrg', () => {
  const ids = (): (() => string) => {
    let n = 0
    return () => `f${++n}`
  }
  it('creates, renames and deletes folders; one folder per chat', () => {
    const org = new ChatOrg(undefined, ids())
    const a = org.createFolder('  Uni ')
    const b = org.createFolder('Work')
    expect(a.name).toBe('Uni')
    expect(() => org.createFolder('   ')).toThrow()
    expect(org.renameFolder(a.id, 'University')).toBe(true)
    expect(org.renameFolder('nope', 'x')).toBe(false)
    expect(org.moveChat('c1', a.id)).toBe(true)
    expect(org.moveChat('c1', b.id)).toBe(true)
    expect(org.folderOf('c1')).toBe(b.id)
    expect(org.moveChat('c1', 'missing')).toBe(false)
    expect(org.folderOf('c1')).toBe(b.id)
    expect(org.deleteFolder(b.id)).toBe(true)
    expect(org.folderOf('c1')).toBeNull()
    expect(org.deleteFolder(b.id)).toBe(false)
    expect(org.moveChat('c1', a.id)).toBe(true)
    expect(org.moveChat('c1', null)).toBe(true)
    expect(org.folderOf('c1')).toBeNull()
    expect(org.folders().map((f) => f.name)).toEqual(['University'])
  })
  it('mutators are plain (not thenable) and never persist by themselves', () => {
    const write = vi.fn(() => Promise.resolve())
    const org = new ChatOrg({ read: () => Promise.resolve(null), write }, ids())
    const f = org.createFolder('x')
    expect((f as unknown as { then?: unknown }).then).toBeUndefined()
    expect((org as unknown as { then?: unknown }).then).toBeUndefined()
    expect(write).not.toHaveBeenCalled()
  })
  it('custom titles, with clearing', () => {
    const org = new ChatOrg()
    org.setCustomTitle('c', ' Mine ')
    expect(org.customTitle('c')).toBe('Mine')
    org.setCustomTitle('c', '')
    expect(org.customTitle('c')).toBeNull()
  })
  it('invalidates the generated cache when lastAt changes', () => {
    const org = new ChatOrg()
    const s = { id: 'c', lastAt: 'T1' }
    expect(org.needsGeneration(s)).toBe(true)
    org.setGenerated('c', 'T1', 'Gen title', 'Gen summary')
    expect(org.needsGeneration(s)).toBe(false)
    expect(org.titleOf(s)).toBe('Gen title')
    expect(org.getGenerated('c', 'T1')?.summary).toBe('Gen summary')
    expect(org.needsGeneration({ id: 'c', lastAt: 'T2' })).toBe(true)
    expect(org.titleOf({ id: 'c', lastAt: 'T2' })).toBeNull()
    org.setCustomTitle('c', 'Custom')
    expect(org.titleOf({ id: 'c', lastAt: 'T2' })).toBe('Custom')
  })
  it('persists and reloads through the injected storage; saves are serialised in order', async () => {
    let stored: string | null = null
    const order: string[] = []
    const storage = {
      read: () => Promise.resolve(stored),
      write: async (d: string): Promise<void> => {
        const n = (JSON.parse(d) as { folders: unknown[] }).folders.length
        // first write is slow: must still finish before the second starts
        await new Promise((r) => setTimeout(r, n === 1 ? 30 : 0))
        order.push(`w${n}`)
        stored = d
      },
    }
    const org = new ChatOrg(storage, ids())
    org.createFolder('a')
    const p1 = org.save()
    org.createFolder('b')
    const p2 = org.save()
    await Promise.all([p1, p2])
    expect(order).toEqual(['w1', 'w2'])
    const again = await ChatOrg.open(storage)
    expect(again.folders().map((f) => f.name)).toEqual(['a', 'b'])
  })
  it('a failed write rejects that save but later saves still work', async () => {
    let fail = true
    const written: string[] = []
    const org = new ChatOrg({
      read: () => Promise.resolve(null),
      write: (d) => (fail ? Promise.reject(new Error('disk')) : Promise.resolve(void written.push(d))),
    })
    await expect(org.save()).rejects.toThrow('disk')
    fail = false
    await org.save()
    expect(written).toHaveLength(1)
  })
  it('loads defensively from corrupt or odd JSON', async () => {
    const open = (raw: string | null): Promise<ChatOrg> => ChatOrg.open({ read: () => Promise.resolve(raw), write: () => Promise.resolve() })
    expect((await open('not json')).folders()).toEqual([])
    expect((await open('[1]')).folders()).toEqual([])
    const org = await open(
      JSON.stringify({
        folders: [{ id: 'f', name: 'F' }, { id: 1 }],
        chatFolder: { a: 'f', b: 'gone' },
        customTitles: { a: 'T', b: 5 },
        generated: { a: { lastAt: 'x', title: 't' }, b: { title: 'no lastAt' } },
      }),
    )
    expect(org.folders()).toEqual([{ id: 'f', name: 'F' }])
    expect(org.folderOf('a')).toBe('f')
    expect(org.folderOf('b')).toBeNull()
    expect(org.customTitle('b')).toBeNull()
    expect(org.getGenerated('a', 'x')?.title).toBe('t')
    expect(org.getGenerated('b', 'x')).toBeNull()
  })
})

describe('searchChats', () => {
  const base = (id: string, over: Partial<ChatSession>): ChatSession => ({
    id, file: id, cwd: 'A:\\Documents\\Proj', project: 'A:\\Documents\\Proj', isWorktree: false,
    startedAt: 'T', lastAt: 'T', messageCount: 1, firstUserText: 'plain', ...over,
  })
  const sessions = [
    base('1', { firstUserText: 'Fix the Login bug' }),
    base('2', { project: 'A:\\Documents\\Garden', summaryLine: 'Watering schedule' }),
    base('3', {}),
    base('4', {}),
  ]
  const org = new ChatOrg()
  org.setCustomTitle('3', 'Tax Return')
  org.setGenerated('4', 'T', 'Gen', 'about kubernetes')
  const ids = (q: string, o: ChatOrg | null = org): string[] => searchChats(sessions, o, q).map((s) => s.id)
  it('matches first user text, project, summaryLine, title and generated summary', () => {
    expect(ids('LOGIN')).toEqual(['1'])
    expect(ids('garden')).toEqual(['2'])
    expect(ids('watering')).toEqual(['2'])
    expect(ids('tax')).toEqual(['3'])
    expect(ids('kubernetes')).toEqual(['4'])
    expect(ids('gen')).toContain('4')
  })
  it('empty query returns all; a stale generated cache is not matched; null org works', () => {
    expect(ids('  ')).toHaveLength(4)
    const stale = [base('4', { lastAt: 'T-new' })]
    expect(searchChats(stale, org, 'kubernetes')).toEqual([])
    expect(ids('login', null)).toEqual(['1'])
  })
})

describe('resumeCommand', () => {
  it('returns cwd, executable and an args array', () => {
    expect(resumeCommand({ cwd: 'A:\\Documents\\Proj', id: 'abc' })).toEqual({ cwd: 'A:\\Documents\\Proj', file: 'claude', args: ['--resume', 'abc'] })
  })
})

describe('streaming over a real file system', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chats-test-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('streams a 20 MB synthetic file with bounded memory and never reads it whole', async () => {
    const proj = join(dir, 'A--Documents-Big')
    mkdirSync(proj)
    const file = join(proj, 'big.jsonl')
    writeFileSync(file, user('first real prompt', { cwd: 'A:\\Documents\\Big' }) + '\n')
    const filler = j({ type: 'assistant', timestamp: '2026-01-02T00:00:00Z', message: { content: [{ type: 'text', text: 'ä€😀'.repeat(300) }] } })
    const block = (filler + '\n').repeat(500)
    const target = 20 * 1024 * 1024
    let written = 0
    while (written < target) {
      appendFileSync(file, block)
      written += Buffer.byteLength(block)
    }
    const spies = [vi.spyOn(realFs.promises, 'readFile')]
    const before = process.memoryUsage().rss
    let peak = before
    const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 5)
    const r = await scanSessions(dir, nodeChatFs())
    clearInterval(timer)
    peak = Math.max(peak, process.memoryUsage().rss)
    for (const s of spies) {
      expect(s).not.toHaveBeenCalled()
      s.mockRestore()
    }
    expect(r).toHaveLength(1)
    expect(r[0]?.firstUserText).toBe('first real prompt')
    expect(r[0]?.messageCount).toBe(1 + 500 * Math.ceil(target / Buffer.byteLength(block)))
    expect(peak - before).toBeLessThan(120 * 1024 * 1024)
  }, 60_000)

  it('decodes multi-byte characters that straddle a stream chunk boundary', async () => {
    const udir = join(dir, 'utf')
    const proj = join(udir, 'C--Utf')
    mkdirSync(proj, { recursive: true })
    const prefix = '{"type":"user","cwd":"C:\\\\'
    // put the 4-byte emoji exactly across the 64 KiB chunk boundary
    const pad = 65534 - Buffer.byteLength(prefix)
    const cwdTail = 'a'.repeat(pad) + '\u00e9\u{1F600}'
    const line = `{"type":"user","cwd":"C:\\\\${cwdTail}","message":{"content":"hi"}}`
    expect(Buffer.byteLength(line.slice(0, line.indexOf('\u{1F600}')))).toBeGreaterThan(65530)
    writeFileSync(join(proj, 'u.jsonl'), '\uFEFF' + line + '\n')
    const [utf] = await scanSessions(udir, nodeChatFs())
    expect(utf?.cwd.endsWith('a\u00e9\u{1F600}')).toBe(true)
    expect(utf?.cwd.includes('\uFFFD')).toBe(false)
  })

  it('works with Dirent objects from the real fs and a missing root', async () => {
    expect(await scanSessions(join(dir, 'does-not-exist'), nodeChatFs())).toEqual([])
    const all = await scanSessions(join(dir, 'utf'), nodeChatFs())
    expect(all.map((s) => s.id)).toEqual(['u'])
  })
})
