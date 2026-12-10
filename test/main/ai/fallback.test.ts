import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createAiLayer, resolveOpenCodePath } from '../../../src/main/ai/layer'
import type { ExecFileCallback, ExecFileFn } from '../../../src/main/ai/providers/types'
import { makeFakes, readLog, tmpLog } from './helpers'

const OC = 'opencode-test-bin'
const NOTE = '(Page images unavailable: working from text.)'
const HOUR = 3_600_000

const ocEvents = (text: string): string =>
  [{ type: 'step_start' }, { type: 'text', part: { text } }, { type: 'step_finish' }].map((e) => JSON.stringify(e)).join('\n') + '\n'

async function setup(opts: { ocFails?: boolean; claudeRemoveDir?: boolean } = {}) {
  const f = makeFakes()
  let t = 1_000_000
  const ocPrompts: string[] = []
  const ocModels: string[] = []
  const execFile = ((file: string, args: readonly string[], o: unknown, cb: ExecFileCallback) => {
    if (file !== OC) return f.execFile(file, args, o as never, cb)
    return Promise.resolve(readFile(args[args.indexOf('-f') + 1]!, 'utf8')).then((p) => {
      ocPrompts.push(p)
      ocModels.push(args[args.indexOf('-m') + 1]!)
      if (opts.ocFails) cb(new Error('boom'), '', '')
      else cb(null, ocEvents('opencode says hi'), '')
    }) as never
  }) as ExecFileFn
  const logPath = await tmpLog()
  const layer = createAiLayer({
    settings: { localModel: 'qwen3:8b' },
    logPath,
    fetch: f.fetch,
    execFile,
    now: () => t,
    opencodePath: OC,
    fallbackModels: () => ['opencode/hy4-flash-free'],
  })
  return {
    f,
    layer,
    ocPrompts,
    ocModels,
    logPath,
    advance: (ms: number) => (t += ms),
  }
}

const ask = (extra: object = {}) => ({
  task: 'umberto-ask' as const,
  input: [{ source: 'uni-study' as const, text: 'What is a monad?' }],
  ...extra,
})

describe('Umberto fallback to OpenCode', () => {
  it('limit on an Umberto task switches it to opencode at once', async () => {
    const { f, layer, ocPrompts, ocModels } = await setup()
    f.mode.claude = 'limit'
    const res = await layer.run(ask())
    expect(res.ok).toBe(true)
    expect(res.provider).toBe('opencode')
    expect(res.output).toBe('opencode says hi')
    expect(res.model).toBe('opencode/hy4-flash-free')
    expect(ocModels).toEqual(['opencode/hy4-flash-free'])
    expect(ocPrompts[0]).toContain('What is a monad?')
    const st = layer.status().fallback
    expect(st.active).toBe(true)
    expect(typeof st.since).toBe('string')
  })

  it('while active, Umberto tasks skip Claude', async () => {
    const { f, layer } = await setup()
    f.mode.claude = 'limit'
    await layer.run(ask())
    const before = f.claudeCalls.length
    const res = await layer.run(ask())
    expect(res.provider).toBe('opencode')
    expect(f.claudeCalls.length).toBe(before)
  })

  it('attachments are dropped in fallback', async () => {
    const { f, layer, ocPrompts } = await setup()
    f.mode.claude = 'limit'
    const res = await layer.run(
      ask({
        attachments: [{ absPath: fileURLToPath(new URL('../../fixtures/study/spike.pdf', import.meta.url)), name: 'lecture-one.pdf' }],
      }),
    )
    expect(res.ok).toBe(true)
    expect(ocPrompts[0]).not.toContain('lecture-one')
    expect(ocPrompts[0]!.trimEnd().endsWith(NOTE)).toBe(true)
  })

  it('no note without attachments', async () => {
    const { f, layer, ocPrompts } = await setup()
    f.mode.claude = 'limit'
    await layer.run(ask())
    expect(ocPrompts[0]).not.toContain(NOTE)
  })

  it('non-Umberto tasks keep queue-and-retry', async () => {
    const { f, layer, ocPrompts } = await setup()
    f.mode.claude = 'limit'
    const res = await layer.run({
      task: 'plan-generation',
      input: [{ source: 'instruction', text: 'Plan my week.' }],
    })
    expect(res.ok).toBe(false)
    expect(res.queued).toBe(true)
    expect(res.provider).toBe('claude')
    expect(ocPrompts).toHaveLength(0)
    expect(layer.status().fallback.active).toBe(false)
  })

  it('non-Umberto tasks still go to Claude while fallback is active', async () => {
    const { f, layer, ocPrompts } = await setup()
    f.mode.claude = 'limit'
    await layer.run(ask())
    const n = ocPrompts.length
    f.mode.claude = 'up'
    const res = await layer.run({
      task: 'plan-generation',
      input: [{ source: 'instruction', text: 'Plan my week.' }],
    })
    expect(res.provider).toBe('claude')
    expect(res.ok).toBe(true)
    expect(ocPrompts).toHaveLength(n)
    expect(layer.status().fallback.active).toBe(true)
  })

  it('probes Claude again after an hour', async () => {
    const { f, layer, advance } = await setup()
    f.mode.claude = 'limit'
    await layer.run(ask())
    f.mode.claude = 'up'
    advance(HOUR - 1000)
    expect((await layer.run(ask())).provider).toBe('opencode')
    advance(2000)
    const res = await layer.run(ask())
    expect(res.provider).toBe('claude')
    expect(res.ok).toBe(true)
    expect(layer.status().fallback.active).toBe(false)
  })

  it('a failed probe keeps fallback active and re-arms the hour', async () => {
    const { f, layer, advance } = await setup()
    f.mode.claude = 'limit'
    await layer.run(ask())
    advance(HOUR + 1)
    const n = f.claudeCalls.length
    const res = await layer.run(ask())
    expect(f.claudeCalls.length).toBe(n + 1)
    expect(res.provider).toBe('opencode')
    expect(layer.status().fallback.active).toBe(true)
    await layer.run(ask())
    expect(f.claudeCalls.length).toBe(n + 1)
  })

  it('all fallback models failing queues the task', async () => {
    const { f, layer } = await setup({ ocFails: true })
    f.mode.claude = 'limit'
    const res = await layer.run(ask())
    expect(res.ok).toBe(false)
    expect(res.queued).toBe(true)
  })

  it('logs provider opencode with the model, content-free', async () => {
    const { f, layer, logPath } = await setup()
    f.mode.claude = 'limit'
    await layer.run(ask())
    const lines = (await readLog(logPath, 2))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>)
    const oc = lines.find((l) => l.provider === 'opencode')!
    expect(oc).toMatchObject({
      task: 'umberto-ask',
      ok: true,
      model: 'opencode/hy4-flash-free',
    })
    expect(JSON.stringify(lines)).not.toContain('monad')
    expect(JSON.stringify(lines)).not.toContain('opencode says hi')
  })

  it('uses DEFAULT_FALLBACK_MODELS when no fallbackModels option is given', async () => {
    const f = makeFakes()
    const seen: string[] = []
    const execFile = ((file: string, args: readonly string[], o: unknown, cb: ExecFileCallback) => {
      if (file !== OC) return f.execFile(file, args, o as never, cb)
      seen.push(args[args.indexOf('-m') + 1]!)
      cb(null, ocEvents('x'), '')
      return undefined as never
    }) as ExecFileFn
    const layer = createAiLayer({
      settings: { localModel: 'q' },
      logPath: await tmpLog(),
      fetch: f.fetch,
      execFile,
      opencodePath: OC,
    })
    f.mode.claude = 'limit'
    await layer.run(ask())
    expect(seen[0]).toBe('opencode/hy4-flash-free')
  })
})

describe('Claude staging cleanup failure', () => {
  it('writes a content-free log entry', async () => {
    const f = makeFakes()
    const logPath = await tmpLog()
    const layer = createAiLayer({
      settings: { localModel: 'q' },
      logPath,
      fetch: f.fetch,
      execFile: f.execFile,
      removeDir: async () => {
        throw new Error('EBUSY secret-path')
      },
    } as never)
    const pdf = new URL('../../fixtures/study/spike.pdf', import.meta.url)
    const res = await layer.run(
      ask({
        attachments: [{ absPath: fileURLToPath(pdf), name: 'spike.pdf' }],
      }),
    )
    expect(res.ok).toBe(true)
    const lines = (await readLog(logPath, 2))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>)
    const c = lines.find((l) => l.error === 'cleanup-failed')!
    expect(c).toMatchObject({
      task: 'umberto-ask',
      provider: 'claude',
      ok: false,
      durationMs: 0,
    })
    expect(JSON.stringify(lines)).not.toContain('secret-path')
  })
})

describe('resolveOpenCodePath', () => {
  const win = {
    platform: 'win32' as NodeJS.Platform,
    env: { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' } as NodeJS.ProcessEnv,
  }
  const exe = 'C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@opencode\\cli\\bin\\opencode.exe'

  it('option beats env beats win32 default', () => {
    const exists = () => true
    expect(
      resolveOpenCodePath({
        ...win,
        option: 'X',
        exists,
        env: { ...win.env, AOS_OPENCODE_PATH: 'Y' },
      }),
    ).toBe('X')
    expect(
      resolveOpenCodePath({
        ...win,
        exists,
        env: { ...win.env, AOS_OPENCODE_PATH: 'Y' },
      }),
    ).toBe('Y')
    expect(resolveOpenCodePath({ ...win, exists })).toBe(exe)
  })

  it('falls back to opencode when the exe is missing or not win32', () => {
    expect(resolveOpenCodePath({ ...win, exists: () => false })).toBe('opencode')
    expect(
      resolveOpenCodePath({
        platform: 'linux',
        env: win.env,
        exists: () => true,
      }),
    ).toBe('opencode')
    expect(resolveOpenCodePath({ platform: 'win32', env: {}, exists: () => true })).toBe('opencode')
  })
})

describe('fallback privacy (BR-02)', () => {
  it('a private part never reaches OpenCode: the task waits for Claude', async () => {
    const { f, layer, ocPrompts } = await setup()
    f.mode.claude = 'limit'
    const res = await layer.run({
      task: 'umberto-ask',
      input: [
        { source: 'uni-study', text: 'What is a monad?' },
        { source: 'thought', text: 'Zanzibar marmalade quokka velocity pendulum harbour lantern '.repeat(2) },
      ],
    })
    expect(res.ok).toBe(false)
    expect(res.queued).toBe(true)
    expect(ocPrompts).toHaveLength(0)
    // fallback is active, but private-part requests still go to Claude, not OpenCode
    f.mode.claude = 'up'
    const again = await layer.run({
      task: 'umberto-ask',
      input: [{ source: 'thought', text: 'Zanzibar marmalade quokka velocity pendulum harbour lantern '.repeat(2) }],
    })
    expect(again.provider).toBe('claude')
    expect(ocPrompts).toHaveLength(0)
  })

  it.each(['plan-generation', 'chat-summary', 'screen-ask', 'weekly-replan'] as const)('OpenCode is never called for %s', async (task) => {
    const { f, layer, ocPrompts } = await setup()
    f.mode.claude = 'limit'
    await layer.run({ task, input: [{ source: 'instruction', text: 'Do it.' }] })
    expect(ocPrompts).toHaveLength(0)
  })

  it('uni-study is reduced for a non-Umberto task, public for an Umberto one', async () => {
    const { f, layer } = await setup()
    const text = 'Zanzibar marmalade quokka velocity pendulum harbour lantern '.repeat(2)
    await layer.run({ task: 'chat-summary', input: [{ source: 'uni-study', text }] })
    expect(f.claudeCalls[0]!.stdin).not.toContain('Zanzibar')
    expect(f.localPrompts).toHaveLength(1)
    await layer.run({ task: 'umberto-ask', input: [{ source: 'uni-study', text }] })
    expect(f.claudeCalls[1]!.stdin).toContain('Zanzibar')
    expect(f.localPrompts).toHaveLength(1)
  })

  it('OpenCode runs with the deny-all config in its env', async () => {
    const f = makeFakes()
    let env: NodeJS.ProcessEnv | undefined
    let args: readonly string[] = []
    const execFile = ((file: string, a: readonly string[], o: { env?: NodeJS.ProcessEnv }, cb: ExecFileCallback) => {
      if (file !== OC) return f.execFile(file, a, o as never, cb)
      env = o.env
      args = a
      cb(null, ocEvents('x'), '')
      return undefined as never
    }) as ExecFileFn
    const layer = createAiLayer({ settings: { localModel: 'q' }, logPath: await tmpLog(), fetch: f.fetch, execFile, opencodePath: OC })
    f.mode.claude = 'limit'
    await layer.run(ask())
    expect(args).toContain('--standalone')
    expect(JSON.parse(env!.OPENCODE_CONFIG_CONTENT!).permission).toEqual({ '*': 'deny' })
  })
})

describe('Umberto calls opt out of the retry queue', () => {
  it('retry:false with Claude unavailable fails at once and leaves nothing queued', async () => {
    const { f, layer } = await setup()
    f.mode.claude = 'missing'
    const res = await layer.run(ask({ retry: false }))
    expect(res.ok).toBe(false)
    expect(res.queued).toBeUndefined()
    expect(layer.status().claude.queued).toBe(0)
  })

  it('a task without the opt-out still queues for retry', async () => {
    const { f, layer } = await setup()
    f.mode.claude = 'missing'
    const res = await layer.run(ask())
    expect(res.queued).toBe(true)
    expect(layer.status().claude.queued).toBe(1)
  })
})
