import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { GatedRequest } from '../../../src/main/ai/AiLayer'
import { ProviderError, ProviderUnavailableError } from '../../../src/main/ai/errors'
import { createAiLayer } from '../../../src/main/ai/layer'
import { createClaudeCliProvider } from '../../../src/main/ai/providers/claudeCli'
import type { ExecFileCallback, ExecFileFn } from '../../../src/main/ai/providers/types'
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

interface Seen {
  args: readonly string[]
  options: { cwd?: string; timeout?: number }
  listing: string[]
}

/** Fake execFile that records argv/options and what the working directory holds at call time. */
function recorder(fail = false): { execFile: ExecFileFn; calls: Seen[] } {
  const calls: Seen[] = []
  const execFile = ((_file: string, args: readonly string[], options: { cwd?: string; timeout?: number }, cb: ExecFileCallback) => {
    calls.push({
      args,
      options,
      listing: options.cwd && existsSync(options.cwd) ? readdirSync(options.cwd).sort() : [],
    })
    return {
      stdin: {
        write() {},
        on() {},
        end() {
          queueMicrotask(() => {
            if (fail) cb(Object.assign(new Error('boom'), { code: 1 }), '', '')
            else
              cb(
                null,
                JSON.stringify({
                  type: 'result',
                  is_error: false,
                  result: 'ok',
                }),
                '',
              )
          })
        },
      },
    }
  }) as ExecFileFn
  return { execFile, calls }
}

function pdfs(names: string[]): { absPath: string; name: string }[] {
  const dir = mkdtempSync(join(tmpdir(), 'aos-test-pdf-'))
  return names.map((name) => {
    const absPath = join(dir, `src-${name}`)
    writeFileSync(absPath, '%PDF-1.4 synthetic')
    return { absPath, name }
  })
}

const gated = (extra: Partial<GatedRequest> = {}): GatedRequest => ({
  provider: 'claude',
  input: 'hi',
  reducedByLocal: false,
  ...extra,
})

describe('claude CLI provider: staged attachments', () => {
  it('with attachments: fresh cwd holds only the copies, Read allowed', async () => {
    const r = recorder()
    const p = createClaudeCliProvider({ execFile: r.execFile })
    await p.send(gated())
    const shared = r.calls[0]!.options.cwd
    await p.send(gated({ attachments: pdfs(['a.pdf', 'Lecture 2 (v1).pdf']) }))
    const c = r.calls[1]!
    expect(c.args[c.args.indexOf('--allowedTools') + 1]).toBe('Read(./**)')
    expect(c.args.filter((a) => a === 'Read')).toEqual([])
    const denied = c.args[c.args.indexOf('--disallowedTools') + 1]!
    expect(denied.split(',')).not.toContain('Read')
    expect(denied).toContain('Bash')
    expect(c.options.cwd).not.toBe(shared)
    expect(c.options.cwd).toMatch(/aos-study-/)
    expect(c.listing).toEqual(['Lecture 2 (v1).pdf', 'a.pdf'].sort())
    expect(c.options.timeout).toBe(600_000)
  })

  it('staged folder is deleted after success and after failure', async () => {
    for (const fail of [false, true]) {
      const r = recorder(fail)
      const p = createClaudeCliProvider({ execFile: r.execFile })
      const res = p.send(gated({ attachments: pdfs(['a.pdf']) }))
      if (fail) await expect(res).rejects.toBeInstanceOf(ProviderError)
      else await res
      expect(existsSync(r.calls[0]!.options.cwd!)).toBe(false)
    }
  })

  it('without attachments args are unchanged', async () => {
    const r = recorder()
    const p = createClaudeCliProvider({ execFile: r.execFile })
    await p.send(gated())
    await p.send(gated({ attachments: [] }))
    const noTools = 'Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,NotebookEdit,Task,Agent'
    for (const c of r.calls) {
      expect(c.args).toEqual(['-p', '--output-format', 'json', '--disallowedTools', noTools])
      expect(c.options.timeout).toBe(300_000)
      expect(c.options.cwd).toMatch(/aos-claude-/)
    }
  })

  it('rejects an attachment name with a path separator', async () => {
    for (const name of ['../x.pdf', 'a/b.pdf', 'a\b.pdf', 'x.txt', 'CON.pdf', 'nul.pdf', 'Com1.pdf', 'lpt9.pdf']) {
      const r = recorder()
      const p = createClaudeCliProvider({ execFile: r.execFile })
      const err = await p
        .send(
          gated({
            attachments: [{ absPath: pdfs(['ok.pdf'])[0]!.absPath, name }],
          }),
        )
        .catch((e: unknown) => e)
      expect(err).toBeInstanceOf(ProviderError)
      expect((err as ProviderError).code).toBe('bad-attachment')
      expect(r.calls).toHaveLength(0)
    }
  })

  it('rejects duplicate names (case-insensitive)', async () => {
    const r = recorder()
    const p = createClaudeCliProvider({ execFile: r.execFile })
    const [a, b] = pdfs(['a.pdf', 'A.PDF'])
    const err = await p.send(gated({ attachments: [a!, b!] })).catch((e: unknown) => e)
    expect((err as ProviderError).code).toBe('bad-attachment')
    expect(r.calls).toHaveLength(0)
  })

  it('reports a failed cleanup without content', async () => {
    const r = recorder()
    const codes: string[] = []
    const p = createClaudeCliProvider({
      execFile: r.execFile,
      removeDir: () => Promise.reject(new Error('EBUSY secret-path')),
      onCleanupError: (c) => codes.push(c),
    })
    await p.send(gated({ attachments: pdfs(['a.pdf']) }))
    expect(codes).toEqual(['cleanup-failed'])
  })
})

describe('claude CLI provider: limit', () => {
  it("limit result sets reason 'limit'", async () => {
    const execFile = ((_f: string, _a: readonly string[], _o: unknown, cb: ExecFileCallback) => {
      queueMicrotask(() => cb(null, JSON.stringify({ is_error: true, result: 'Claude usage limit reached' }), ''))
      return { stdin: { write() {}, on() {}, end() {} } }
    }) as ExecFileFn
    const err = await createClaudeCliProvider({ execFile }).send(gated()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProviderUnavailableError)
    expect((err as ProviderUnavailableError).reason).toBe('limit')
  })

  it.each(['Prompt exceeds the context limit', 'Output token limit reached for this answer', 'The limit of the function is 3'])(
    'error text "%s" is not the usage limit',
    async (result) => {
      const execFile = ((_f: string, _a: readonly string[], _o: unknown, cb: ExecFileCallback) => {
        queueMicrotask(() => cb(null, JSON.stringify({ is_error: true, result }), ''))
        return { stdin: { write() {}, on() {}, end() {} } }
      }) as ExecFileFn
      const err = await createClaudeCliProvider({ execFile }).send(gated()).catch((e: unknown) => e)
      expect(err).not.toBeInstanceOf(ProviderUnavailableError)
    },
  )
})
