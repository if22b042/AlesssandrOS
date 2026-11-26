import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createAiLayer } from '../../../src/main/ai/layer'
import { makeFakes, tmpLog } from './helpers'

describe('claude CLI provider', () => {
  it('sends the prompt on stdin, never in argv, without a shell', async () => {
    const f = makeFakes()
    const seen: unknown[] = []
    const inner = f.execFile
    f.execFile = (file, args, options, cb) => {
      seen.push(options)
      return inner(file, args, options, cb)
    }
    const layer = createAiLayer({
      settings: { localModel: 'qwen3:8b' },
      logPath: await tmpLog(),
      fetch: f.fetch,
      execFile: f.execFile,
      claudePath: 'claude-test',
    })
    const res = await layer.run({ task: 'what-would-happen', input: [{ source: 'instruction', text: 'UNIQUE-PROMPT-TEXT' }] })
    expect(res).toMatchObject({ ok: true, output: 'claude says ok' })
    const call = f.claudeCalls[0]!
    expect(call.file).toBe('claude-test')
    expect(call.args.slice(0, 3)).toEqual(['-p', '--output-format', 'json'])
    // No tools in app tasks (BR-02): built-in file/shell/web tools are disallowed.
    expect(call.args).toContain('--disallowedTools')
    expect(call.args[call.args.indexOf('--disallowedTools') + 1]).toMatch(/Read.*Bash|Bash.*Read/)
    expect(call.args.join(' ')).not.toContain('UNIQUE-PROMPT-TEXT')
    expect(call.stdin).toContain('UNIQUE-PROMPT-TEXT')
    expect(seen[0]).toMatchObject({ shell: false, timeout: 300_000 })
    // Runs in an empty temp working directory, never in the app or data folder.
    expect((seen[0] as { cwd?: string }).cwd).toMatch(/aos-claude-/)
  })

  it('uses AOS_CLAUDE_PATH when set, else claude on PATH', async () => {
    const f = makeFakes()
    const layer = createAiLayer({ settings: { localModel: 'qwen3:8b' }, logPath: await tmpLog(), fetch: f.fetch, execFile: f.execFile })
    const old = process.env.AOS_CLAUDE_PATH
    try {
      delete process.env.AOS_CLAUDE_PATH
      await layer.run({ task: 'chat-title', input: [{ source: 'instruction', text: 'a' }] })
      process.env.AOS_CLAUDE_PATH = 'C:\\tools\\claude.exe'
      await layer.run({ task: 'chat-title', input: [{ source: 'instruction', text: 'a' }] })
    } finally {
      if (old === undefined) delete process.env.AOS_CLAUDE_PATH
      else process.env.AOS_CLAUDE_PATH = old
    }
    expect(f.claudeCalls.map((c) => c.file)).toEqual(['claude', 'C:\\tools\\claude.exe'])
  })

  it('unreadable CLI output is a terminal error, not a retry', async () => {
    const f = makeFakes()
    const orig = f.execFile
    f.execFile = (file, args, o, cb) => orig(file, args, o, (e, out, err) => cb(e, file === 'ollama' ? out : 'not json', err))
    const layer = createAiLayer({ settings: { localModel: 'qwen3:8b' }, logPath: await tmpLog(), fetch: f.fetch, execFile: f.execFile })
    const res = await layer.run({ task: 'chat-title', input: [{ source: 'instruction', text: 'a' }] })
    expect(res.ok).toBe(false)
    expect(res.queued).toBeUndefined()
    expect(res.error).not.toContain('not json')
  })

  it('no module outside layer.ts imports the claude provider', () => {
    const root = join(__dirname, '..', '..', '..', 'src')
    const offenders: string[] = []
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.tsx?$/.test(name) && !p.endsWith(join('ai', 'layer.ts')) && !p.endsWith('claudeCli.ts')) {
          if (/claudeCli/.test(readFileSync(p, 'utf8'))) offenders.push(p)
        }
      }
    }
    walk(root)
    expect(offenders).toEqual([])
  })
})
