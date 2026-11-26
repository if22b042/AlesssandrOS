import { describe, expect, it, vi } from 'vitest'
import {
  ProjectRegistry,
  ProjectRunner,
  addTodoToText,
  appendTodo,
  checkUrl,
  lastTouched,
  openEditor,
  openFolder,
  parseCommand,
  parseStatus,
  planSpawn,
  startClaude,
  updateStatus,
  validateProject,
} from '../../../src/main/projects/index'
import type { ChatSession } from '../../../src/main/chats/types'
import type { ExecFileLike, Project } from '../../../src/main/projects/index'

const proj: Project = { id: 'p1', name: 'Demo', folder: 'C:\\code\\demo', url: 'http://localhost:3000', startCommand: 'npm run dev' }

function memRegistry(folders: string[] = ['C:\\code\\demo']) {
  let text: string | null = null
  const registry = new ProjectRegistry({
    read: async () => text,
    write: async (t) => {
      text = t
    },
    folderExists: async (f) => folders.includes(f),
  })
  return { registry, get: () => text }
}

describe('registry', () => {
  it('validates name, absolute folder, existing folder, http url', async () => {
    const io = { folderExists: async (f: string) => f === 'C:\\code\\demo' }
    expect(await validateProject({ name: '', folder: 'C:\\code\\demo' }, io)).toMatch(/Name/)
    expect(await validateProject({ name: 'a', folder: 'relative/dir' }, io)).toMatch(/absolute/)
    expect(await validateProject({ name: 'a', folder: 'C:\\nope' }, io)).toMatch(/exist/)
    expect(await validateProject({ name: 'a', folder: 'C:\\code\\demo', url: 'ftp://x' }, io)).toMatch(/URL/)
    expect(await validateProject({ name: 'a', folder: 'C:\\code\\demo', url: 'not a url' }, io)).toMatch(/URL/)
    expect(await validateProject({ name: 'a', folder: 'C:\\code\\demo', url: 'http://localhost:5173' }, io)).toBeNull()
    expect(await validateProject({ name: 'a', folder: 'C:\\code\\demo', url: 'https://example.com' }, io)).toBeNull()
  })

  it('adds, updates and removes', async () => {
    const { registry } = memRegistry()
    const a = await registry.upsert({ name: ' Demo ', folder: 'C:\\code\\demo', editor: 'code' })
    expect(a.name).toBe('Demo')
    expect((await registry.list()).length).toBe(1)
    await registry.upsert({ id: a.id, name: 'Renamed', folder: 'C:\\code\\demo', url: 'http://localhost:1' })
    const list = await registry.list()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ name: 'Renamed', url: 'http://localhost:1' })
    expect(await registry.remove('missing')).toBe(false)
    expect(await registry.remove(a.id)).toBe(true)
    expect(await registry.list()).toEqual([])
  })

  it('rejects invalid input without writing, and survives a corrupt file', async () => {
    const { registry, get } = memRegistry()
    await expect(registry.upsert({ name: 'x', folder: 'D:\\gone' })).rejects.toThrow(/exist/)
    expect(get()).toBeNull()
    const bad = new ProjectRegistry({ read: async () => '{oops', write: async () => undefined, folderExists: async () => true })
    expect(await bad.list()).toEqual([])
  })
})

describe('checkUrl', () => {
  it('any HTTP response is up, even 500', async () => {
    expect(await checkUrl('http://x', async () => ({ status: 500 }))).toBe('up')
  })
  it('network error is down', async () => {
    expect(await checkUrl('http://x', async () => Promise.reject(new Error('ECONNREFUSED')))).toBe('down')
  })
  it('timeout is down', async () => {
    const never = () => new Promise<{ status: number }>(() => undefined)
    expect(await checkUrl('http://x', never, 20)).toBe('down')
  })
})

describe('command parsing and spawn plan', () => {
  it('splits quoted args', () => {
    expect(parseCommand('node "my server.js" --port 3000 \'a b\'')).toEqual(['node', 'my server.js', '--port', '3000', 'a b'])
    expect(parseCommand('   ')).toEqual([])
  })
  it('runs npm through cmd.exe with one command argument on Windows', () => {
    const plan = planSpawn('npm run dev', 'win32')
    expect(plan).toEqual({ file: 'cmd.exe', args: ['/d', '/s', '/c', '"npm run dev"'], windowsVerbatimArguments: true })
    expect(planSpawn('run.cmd --x', 'win32')?.file).toBe('cmd.exe')
  })
  it('runs plain executables directly with an argument array', () => {
    expect(planSpawn('python -m http.server 8000', 'win32')).toEqual({
      file: 'python',
      args: ['-m', 'http.server', '8000'],
      windowsVerbatimArguments: false,
    })
    expect(planSpawn('npm run dev', 'linux')?.file).toBe('npm')
    expect(planSpawn('', 'win32')).toBeNull()
  })
})

const flush = () => new Promise<void>((r) => setTimeout(r, 0))

describe('ProjectRunner', () => {
  function setup(fetchImpl: () => Promise<{ status: number }>, exitOnSpawn = false) {
    let t = 0
    const exec = vi.fn<ExecFileLike>(async () => ({ stdout: '', stderr: '' }))
    const spawned: { plan: unknown; opts: unknown }[] = []
    let exitCb: () => void = () => undefined
    const runner = new ProjectRunner({
      fetch: fetchImpl,
      execFile: exec,
      spawn: (plan, opts) => {
        spawned.push({ plan, opts })
        return {
          pid: 4242,
          onExit: (cb) => {
            exitCb = cb
            if (exitOnSpawn) cb()
          },
        }
      },
      userDataDir: 'C:\\ud',
      platform: 'win32',
      sleep: async (ms) => {
        t += ms
      },
      now: () => t,
      startTimeoutMs: 5000,
      pollMs: 1000,
    })
    return { runner, exec, spawned, exit: () => exitCb() }
  }

  it('spawns in the project folder with a log path and waits until the URL answers', async () => {
    let calls = 0
    const { runner, spawned } = setup(async () => {
      if (++calls < 3) throw new Error('down')
      return { status: 200 }
    })
    // first call (pre-check) and next poll fail, then up
    const res = await runner.startProject(proj)
    expect(res).toEqual({ ok: true, message: 'Running' })
    expect(spawned).toHaveLength(1)
    expect(spawned[0]?.opts).toEqual({ cwd: 'C:\\code\\demo', logPath: 'C:\\ud\\projects\\p1.log' })
    expect(runner.isTracked('p1')).toBe(true)
  })

  it('does not spawn when already up, and reports a timeout', async () => {
    const up = setup(async () => ({ status: 200 }))
    expect((await up.runner.startProject(proj)).message).toBe('Already running')
    expect(up.spawned).toHaveLength(0)
    const down = setup(async () => Promise.reject(new Error('x')))
    const r = await down.runner.startProject(proj)
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/Not answering/)
  })

  it('stops early when the process exits', async () => {
    const s = setup(async () => Promise.reject(new Error('x')), true)
    const r = await s.runner.startProject(proj)
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/stopped early/)
    expect(s.runner.isTracked('p1')).toBe(false)
  })

  it('requires a start command', async () => {
    const s = setup(async () => ({ status: 200 }))
    expect((await s.runner.startProject({ ...proj, startCommand: undefined })).ok).toBe(false)
  })

  it('stops the process tree with taskkill via execFile args', async () => {
    const s = setup(async () => Promise.reject(new Error('x')))
    void s.runner.startProject(proj)
    await flush()
    const r = await s.runner.stopProject(proj)
    expect(r.ok).toBe(true)
    expect(s.exec).toHaveBeenCalledWith('taskkill', ['/pid', '4242', '/T', '/F'])
    expect((await s.runner.stopProject(proj)).ok).toBe(false)
  })
})

const TEMPLATE = `# Demo: Status
Last updated: 2026-11-20 by AlessandrOS

## Goal
Ship the first version.

## To-dos
- [ ] write tests
- [x] set up repo

## Open
- which host?

## Recent progress
- added login
- fixed build
`

describe('STATUS.md', () => {
  it('parses the template', () => {
    expect(parseStatus(TEMPLATE)).toEqual({
      goal: 'Ship the first version.',
      todos: [
        { text: 'write tests', done: false },
        { text: 'set up repo', done: true },
      ],
      open: ['which host?'],
      progress: ['added login', 'fixed build'],
      lastUpdated: '2026-11-20 by AlessandrOS',
    })
  })
  it('tolerates a messy file', () => {
    const s = parseStatus('intro text\r\n## goal\r\nA\r\nB\r\n## TODOS\r\n* [X] done\r\n- plain\r\n- [ ]\r\n## Notes\r\n- ignored\r\n## Recent Progress\r\n+ one')
    expect(s.goal).toBe('A B')
    expect(s.todos).toEqual([
      { text: 'done', done: true },
      { text: 'plain', done: false },
    ])
    expect(s.open).toEqual([])
    expect(s.progress).toEqual(['one'])
    expect(s.lastUpdated).toBeUndefined()
  })
  it('handles an empty file', () => {
    expect(parseStatus('')).toEqual({ goal: '', todos: [], open: [], progress: [] })
  })
  it('appendTodo creates the section when missing', async () => {
    const files = new Map<string, string>([['S.md', '# Demo: Status\n\n## Goal\nX\n']])
    const io = { read: async (p: string) => files.get(p) ?? null, writeAtomic: async (p: string, t: string) => void files.set(p, t) }
    await appendTodo('S.md', 'new thing', io)
    expect(files.get('S.md')).toBe('# Demo: Status\n\n## Goal\nX\n\n## To-dos\n- [ ] new thing\n')
    await appendTodo('missing.md', 'first', io)
    expect(parseStatus(files.get('missing.md') ?? '').todos).toEqual([{ text: 'first', done: false }])
    await expect(appendTodo('S.md', '  ', io)).rejects.toThrow()
  })
  it('appendTodo adds to the end of an existing list, before the next section', () => {
    const out = addTodoToText(TEMPLATE, 'ship it')
    const p = parseStatus(out)
    expect(p.todos.map((t) => t.text)).toEqual(['write tests', 'set up repo', 'ship it'])
    expect(p.open).toEqual(['which host?'])
    expect(out).toContain('- [x] set up repo\n- [ ] ship it\n\n## Open')
  })
})

describe('updateStatus', () => {
  const sessions = [
    { file: 'C:\\.claude\\a.jsonl', project: 'c:\\code\\demo' },
    { file: 'C:\\.claude\\b.jsonl', project: 'C:\\code\\other' },
  ] as ChatSession[]

  it('runs the claude CLI in the folder with the prompt on stdin', async () => {
    const run = vi.fn<ExecFileLike>(async () => ({ stdout: '{}', stderr: '' }))
    const res = await updateStatus(proj, { run, sessions, today: '2026-11-26' })
    expect(res.ok).toBe(true)
    const [file, args, opts] = run.mock.calls[0] as [string, string[], { cwd: string; input: string }]
    expect(file).toBe('claude')
    expect(args).toEqual(['-p', '--output-format', 'json', '--allowedTools', 'Read,Glob,Grep,Write'])
    expect(opts.cwd).toBe('C:\\code\\demo')
    expect(opts.input).toContain('C:\\.claude\\a.jsonl')
    expect(opts.input).not.toContain('b.jsonl')
    for (const h of ['## Goal', '## To-dos', '## Open', '## Recent progress', 'Last updated: 2026-11-26']) expect(opts.input).toContain(h)
  })
  it('reports a missing CLI calmly', async () => {
    const run: ExecFileLike = async () => {
      throw Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' })
    }
    expect(await updateStatus(proj, { run, sessions })).toEqual({ ok: false, message: 'Claude CLI not installed' })
  })
  it('reports other failures', async () => {
    const run: ExecFileLike = async () => {
      throw new Error('boom')
    }
    const r = await updateStatus(proj, { run, sessions })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('boom')
  })
})

describe('lastTouched', () => {
  function fakeFs(tree: Record<string, string[]>, mtimes: Record<string, number>) {
    const seen: string[] = []
    return {
      seen,
      fs: {
        readdir: async (dir: string) => {
          seen.push(dir)
          return (tree[dir] ?? []).map((n) => ({ name: n.replace(/\/$/, ''), isDirectory: n.endsWith('/') }))
        },
        mtimeMs: async (p: string) => mtimes[p] ?? 0,
      },
    }
  }

  it('returns the newest mtime and skips ignored folders', async () => {
    const { fs, seen } = fakeFs(
      { R: ['a.ts', 'src/', 'node_modules/', '.git/', 'out/', 'dist/', '.venv/'], 'R/src': ['b.ts'], 'R/node_modules': ['x.js'] },
      { 'R/a.ts': 10, 'R/src/b.ts': 30, 'R/node_modules/x.js': 999 },
    )
    expect(await lastTouched('R', fs)).toBe(30)
    expect(seen).toEqual(['R', 'R/src'])
  })
  it('returns null for an empty folder and caps scanned entries', async () => {
    expect(await lastTouched('R', fakeFs({}, {}).fs)).toBeNull()
    const names = Array.from({ length: 20 }, (_, i) => `f${i}`)
    const mt: Record<string, number> = {}
    names.forEach((n, i) => (mt[`R/${n}`] = i + 1))
    expect(await lastTouched('R', fakeFs({ R: names }, mt).fs, 5)).toBe(5)
  })
})

describe('open actions', () => {
  it('use argument arrays', async () => {
    const run = vi.fn<ExecFileLike>(async () => ({ stdout: '', stderr: '' }))
    await openFolder(proj, run)
    expect(run).toHaveBeenCalledWith('explorer.exe', ['C:\\code\\demo'], undefined)
    await openEditor({ ...proj, editor: 'subl' }, run)
    expect(run).toHaveBeenLastCalledWith('subl', ['C:\\code\\demo'], undefined)
    await openEditor(proj, run)
    const last = run.mock.calls.at(-1) as [string, string[]]
    expect(last[1].at(-1)).toBe('C:\\code\\demo')
    expect(last[1]).toContain('code')
  })
  it('starts Claude in Windows Terminal when present, else via cmd start', async () => {
    const run = vi.fn<ExecFileLike>(async () => ({ stdout: '', stderr: '' }))
    await startClaude(proj, run, async () => true)
    expect(run).toHaveBeenLastCalledWith('wt.exe', ['-d', 'C:\\code\\demo', 'claude'], undefined)
    await startClaude(proj, run, async () => false)
    expect(run).toHaveBeenLastCalledWith('cmd.exe', ['/c', 'start', '', '/d', 'C:\\code\\demo', 'claude'], undefined)
  })
})
