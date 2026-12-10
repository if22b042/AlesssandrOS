import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiInputPart } from '../../../src/main/ai/AiLayer'
import { createAiLayer } from '../../../src/main/ai/layer'
import { createPrivacyGate, isPrivateSource, leaksPrivateText } from '../../../src/main/ai/privacyGate'
import { NEUTRAL, PRIVATE_TEXT, makeFakes, sharesRun, tmpLog } from './helpers'

const PUBLIC_TEXT = 'Explain the difference between BFS and DFS for the algorithms course.'

async function layerWith(f = makeFakes()) {
  const layer = createAiLayer({ settings: { localModel: 'qwen3:8b' }, logPath: await tmpLog(), fetch: f.fetch, execFile: f.execFile })
  return { f, layer }
}

const PRIVATE_SOURCES = ['thought', 'review', 'feedback', 'workout', 'tito', 'mail-summary', 'diary-from-the-future']

afterEach(() => {
  vi.useRealTimers()
})

describe('privacy gate (BR-02)', () => {
  it('classifies sources default-deny', () => {
    for (const s of ['thought', 'review', 'feedback', 'workout', 'tito', 'mail-summary', 'whatever', '', undefined, null, 42]) {
      expect(isPrivateSource(s)).toBe(true)
    }
    for (const s of ['public-web', 'course-material', 'code', 'instruction', 'block', 'goal', 'milestone']) {
      expect(isPrivateSource(s)).toBe(false)
    }
  })

  it.each(PRIVATE_SOURCES)('claude task never receives raw %s text', async (source) => {
    const { f, layer } = await layerWith()
    const res = await layer.run({
      task: 'plan-generation',
      input: [
        { source: 'instruction', text: PUBLIC_TEXT },
        { source: source as AiInputPart['source'], text: PRIVATE_TEXT },
      ],
    })
    expect(res.ok).toBe(true)
    expect(f.claudeCalls).toHaveLength(1)
    const sent = f.claudeCalls[0]!.stdin
    expect(sent).toContain(PUBLIC_TEXT)
    expect(sent).toContain(NEUTRAL)
    expect(sharesRun(PRIVATE_TEXT, sent)).toBe(false)
    for (const secret of ['fenwick.test@example.invalid', '1234567', 'private.example.invalid', 'Quasimodo']) {
      expect(sent).not.toContain(secret)
    }
  })

  it('uni-study parts reach Claude verbatim', async () => {
    const { f, layer } = await layerWith()
    const res = await layer.run({ task: 'umberto-ask', input: [{ source: 'uni-study', text: PRIVATE_TEXT }] })
    expect(res.ok).toBe(true)
    expect(f.claudeCalls[0]!.stdin).toContain(PRIVATE_TEXT)
    expect(f.localPrompts).toHaveLength(0)
    expect(isPrivateSource('uni-study', 'umberto-ask')).toBe(false)
  })

  it('thought parts are still reduced next to uni-study', async () => {
    const { f, layer } = await layerWith()
    const thought = 'Zanzibar marmalade quokka velocity pendulum harbour lantern '.repeat(2)
    await layer.run({
      task: 'umberto-ask',
      input: [
        { source: 'uni-study', text: PRIVATE_TEXT },
        { source: 'thought', text: thought },
      ],
    })
    const sent = f.claudeCalls[0]!.stdin
    expect(sent).toContain(PRIVATE_TEXT)
    expect(sent).not.toContain('Zanzibar')
    expect(sent).toContain(NEUTRAL)
    expect(f.localPrompts).toHaveLength(1)
  })

  it('gate flags reducedByLocal only when a private part was reduced', async () => {
    let calls = 0
    const gate = createPrivacyGate({ complete: async () => ((calls++), { text: NEUTRAL }) })
    const study: AiInputPart = { source: 'uni-study', text: PRIVATE_TEXT }
    const onlyStudy = await gate.prepare({ task: 'umberto-ask', input: [study] }, 'claude')
    expect(onlyStudy.input).toContain(PRIVATE_TEXT)
    expect(onlyStudy.reducedByLocal).toBe(false)
    expect(calls).toBe(0)
    const mixed = await gate.prepare({ task: 'umberto-ask', input: [study, { source: 'thought', text: PRIVATE_TEXT }] }, 'claude')
    expect(mixed.reducedByLocal).toBe(true)
    expect(calls).toBe(1)
  })

  it('treats a part with a missing source as private', async () => {
    const { f, layer } = await layerWith()
    const res = await layer.run({ task: 'weekly-replan', input: [{ text: PRIVATE_TEXT } as unknown as AiInputPart] })
    expect(res.ok).toBe(true)
    expect(sharesRun(PRIVATE_TEXT, f.claudeCalls[0]!.stdin)).toBe(false)
    expect(f.localPrompts).toHaveLength(1)
  })

  it('does not mention an unknown source name in what claude sees', async () => {
    const { f, layer } = await layerWith()
    await layer.run({ task: 'chat-summary', input: [{ source: 'secret-label-xyz' as AiInputPart['source'], text: PRIVATE_TEXT }] })
    expect(f.claudeCalls[0]!.stdin).not.toContain('secret-label-xyz')
  })

  it('a summary that echoes the private text verbatim fails the request; claude is never called', async () => {
    const { f, layer } = await layerWith()
    f.localReply = () => PRIVATE_TEXT
    const res = await layer.run({ task: 'plan-generation', input: [{ source: 'thought', text: PRIVATE_TEXT }] })
    expect(res.ok).toBe(false)
    expect(res.error).toBe('privacy: summary rejected')
    expect(res.queued).toBeUndefined()
    expect(f.claudeCalls).toHaveLength(0)
    expect(f.localPrompts).toHaveLength(2) // first try + one stricter retry
  })

  it('a partial leak (6-word run, e-mail, phone, URL) is rejected, and the stricter retry can recover', async () => {
    const leaks = [
      'They said could not sleep properly at all last night.',
      'Contact fenwick.test@example.invalid about it.',
      'Number is 0043 660 1234567 apparently.',
      'See https://private.example.invalid/notes/42 now.',
    ]
    for (const leak of leaks) {
      const { f, layer } = await layerWith()
      f.localReply = (_p, call) => (call === 1 ? leak : NEUTRAL)
      const res = await layer.run({ task: 'plan-generation', input: [{ source: 'thought', text: PRIVATE_TEXT }] })
      expect(res.ok).toBe(true)
      expect(f.localPrompts).toHaveLength(2)
      expect(f.claudeCalls[0]!.stdin).not.toContain(leak)
    }
    const { f, layer } = await layerWith()
    f.localReply = () => leaks[1]!
    const res = await layer.run({ task: 'plan-generation', input: [{ source: 'thought', text: PRIVATE_TEXT }] })
    expect(res.error).toBe('privacy: summary rejected')
    expect(f.claudeCalls).toHaveLength(0)
  })

  it('an empty summary is rejected', async () => {
    const { f, layer } = await layerWith()
    f.localReply = () => '   '
    const res = await layer.run({ task: 'plan-generation', input: [{ source: 'thought', text: PRIVATE_TEXT }] })
    expect(res.error).toBe('privacy: summary rejected')
    expect(f.claudeCalls).toHaveLength(0)
  })

  it('summaries are cut to 80 words', async () => {
    const { f, layer } = await layerWith()
    f.localReply = () => Array.from({ length: 200 }, (_, i) => `calm${i}`).join(' ')
    await layer.run({ task: 'plan-generation', input: [{ source: 'review', text: PRIVATE_TEXT }] })
    expect(f.claudeCalls[0]!.stdin.split(/\s+/).filter((w) => w.startsWith('calm'))).toHaveLength(80)
  })

  it('local tasks pass private parts unchanged to the local model only', async () => {
    const { f, layer } = await layerWith()
    const res = await layer.run({ task: 'thoughts-to-suggestions', input: [{ source: 'thought', text: PRIVATE_TEXT }] })
    expect(res.ok).toBe(true)
    expect(res.provider).toBe('local')
    expect(f.localPrompts[0]).toContain(PRIVATE_TEXT)
    expect(f.claudeCalls).toHaveLength(0)
  })

  it('screen text is private by default-deny and never in the public allow-list', () => {
    expect(isPrivateSource('screen')).toBe(true)
  })

  it('screen-ask (claude): the gate replaces the screen part with the local summary, never the raw text', async () => {
    const { f, layer } = await layerWith()
    const res = await layer.run({
      task: 'screen-ask',
      input: [
        { source: 'instruction', text: PUBLIC_TEXT },
        { source: 'screen', text: PRIVATE_TEXT },
      ],
    })
    expect(res.ok).toBe(true)
    expect(res.provider).toBe('claude')
    const sent = f.claudeCalls[0]!.stdin
    expect(sent).toContain(PUBLIC_TEXT)
    expect(sent).toContain(NEUTRAL)
    expect(sharesRun(PRIVATE_TEXT, sent)).toBe(false)
    for (const secret of ['fenwick.test@example.invalid', '1234567', 'private.example.invalid', 'Quasimodo']) {
      expect(sent).not.toContain(secret)
    }
  })

  it('screen-ask: a summary that leaks the screen text is rejected and nothing reaches claude', async () => {
    const { f, layer } = await layerWith()
    f.localReply = () => PRIVATE_TEXT
    const res = await layer.run({ task: 'screen-ask', input: [{ source: 'screen', text: PRIVATE_TEXT }] })
    expect(res.ok).toBe(false)
    expect(f.claudeCalls).toHaveLength(0)
  })

  it('screen-summary (local): the screen text reaches the local model as is, claude is never called', async () => {
    const { f, layer } = await layerWith()
    const res = await layer.run({ task: 'screen-summary', input: [{ source: 'screen', text: PRIVATE_TEXT }] })
    expect(res.ok).toBe(true)
    expect(res.provider).toBe('local')
    expect(f.localPrompts[0]).toContain(PRIVATE_TEXT)
    expect(f.claudeCalls).toHaveLength(0)
  })

  it('leaksPrivateText unit checks', () => {
    expect(leaksPrivateText(PRIVATE_TEXT, NEUTRAL)).toBe(false)
    expect(leaksPrivateText(PRIVATE_TEXT, 'COULD NOT, sleep... properly at ALL')).toBe(true)
    expect(leaksPrivateText('felt very tired today', 'I felt very tired today')).toBe(true) // short text echoed whole
    expect(leaksPrivateText('a b c d e f g', 'one two three')).toBe(false)
  })
})

describe('provider availability', () => {
  it('local down + private claude task: queued, claude never called', async () => {
    const { f, layer } = await layerWith()
    f.mode.local = 'down'
    const res = await layer.run({ task: 'plan-generation', input: [{ source: 'thought', text: PRIVATE_TEXT }] })
    expect(res.ok).toBe(false)
    expect(res.queued).toBe(true)
    expect(res.error).toMatch(/not running/)
    expect(f.claudeCalls).toHaveLength(0)
    expect(layer.status().claude.queued).toBe(1)
    expect(layer.status().local.lastError).toMatch(/not running/)
  })

  it('local down + public-only claude task still runs', async () => {
    const { f, layer } = await layerWith()
    f.mode.local = 'down'
    const res = await layer.run({ task: 'quiz-generation', input: [{ source: 'course-material', text: PUBLIC_TEXT }] })
    expect(res.ok).toBe(true)
    expect(f.claudeCalls).toHaveLength(1)
    expect(f.claudeCalls[0]!.stdin).toContain(PUBLIC_TEXT)
  })

  it('reports not installed, not running and model missing distinctly', async () => {
    const down = makeFakes()
    down.mode.local = 'down'
    const a = await layerWith(down)
    expect((await a.layer.run({ task: 'command-parse', input: [{ source: 'command', text: 'x' }] })).error).toMatch(/not running/)
    const none = makeFakes()
    none.mode.local = 'down'
    none.mode.ollamaInstalled = false
    const b = await layerWith(none)
    expect((await b.layer.run({ task: 'command-parse', input: [{ source: 'command', text: 'x' }] })).error).toMatch(/not installed/)
    const miss = makeFakes()
    miss.mode.local = 'model-missing'
    const c = await layerWith(miss)
    expect((await c.layer.run({ task: 'command-parse', input: [{ source: 'command', text: 'x' }] })).error).toMatch(/"qwen3:8b" is not installed/)
  })

  it('Claude CLI missing: unavailable, queued, calm status', async () => {
    const { f, layer } = await layerWith()
    f.mode.claude = 'missing'
    const res = await layer.run({ task: 'status-update', input: [{ source: 'code', text: 'diff' }] })
    expect(res).toMatchObject({ ok: false, queued: true, provider: 'claude', error: 'Claude CLI not found' })
    expect(layer.status().claude).toEqual({ queued: 1, lastError: 'Claude CLI not found' })
    expect(layer.status().local).toEqual({ queued: 0, lastError: undefined })
  })

  it('usage limit is treated as unavailable', async () => {
    const { f, layer } = await layerWith()
    f.mode.claude = 'limit'
    const res = await layer.run({ task: 'status-update', input: [{ source: 'code', text: 'diff' }] })
    expect(res.queued).toBe(true)
    expect(res.error).toMatch(/limit/)
  })

  it('queued task is retried with backoff and finishes (summary not recomputed)', async () => {
    vi.useFakeTimers()
    const f = makeFakes()
    f.mode.claude = 'missing'
    const late: unknown[] = []
    const layer = createAiLayer({
      settings: { localModel: 'qwen3:8b' },
      logPath: await tmpLog(),
      fetch: f.fetch,
      execFile: f.execFile,
      backoffMs: [1000, 5000],
      onQueuedResult: (r) => late.push(r),
    })
    const res = await layer.run({ task: 'plan-generation', input: [{ source: 'thought', text: PRIVATE_TEXT }] })
    expect(res.queued).toBe(true)
    expect(f.localPrompts).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1000) // still missing: second attempt, next wait 5000
    expect(late).toHaveLength(0)
    expect(layer.status().claude.queued).toBe(1)
    f.mode.claude = 'up'
    await vi.advanceTimersByTimeAsync(4999)
    expect(late).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(2)
    expect(late).toHaveLength(1)
    expect(late[0]).toMatchObject({ ok: true, output: 'claude says ok' })
    expect(f.localPrompts).toHaveLength(1)
    expect(layer.status().claude).toEqual({ queued: 0, lastError: undefined })
    expect(sharesRun(PRIVATE_TEXT, f.claudeCalls.at(-1)!.stdin)).toBe(false)
  })

  it('schedule() does not start before notBefore', async () => {
    vi.useFakeTimers()
    const f = makeFakes()
    const layer = createAiLayer({ settings: { localModel: 'qwen3:8b' }, logPath: await tmpLog(), fetch: f.fetch, execFile: f.execFile })
    const p = layer.schedule({ task: 'chat-summary', input: [{ source: 'instruction', text: 'sum up' }] }, Date.now() + 60_000)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(f.claudeCalls).toHaveLength(0)
    expect(layer.status().claude.queued).toBe(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect((await p).ok).toBe(true)
    expect(f.claudeCalls).toHaveLength(1)
  })

  it('attachments are dropped for non-Umberto tasks', async () => {
    const gate = createPrivacyGate({ complete: async () => ({ text: NEUTRAL }) })
    const attachments = [{ absPath: 'C:/x/a.pdf', name: 'a.pdf' }]
    const input = [{ source: 'uni-study' as const, text: 'q' }]
    expect((await gate.prepare({ task: 'plan-generation', input, attachments }, 'claude')).attachments).toBeUndefined()
    expect((await gate.prepare({ task: 'umberto-ask', input, attachments }, 'claude')).attachments).toEqual(attachments)
    expect((await gate.prepare({ task: 'umberto-ask', input, attachments }, 'local')).attachments).toBeUndefined()
  })
})
