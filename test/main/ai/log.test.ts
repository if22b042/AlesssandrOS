import { describe, expect, it } from 'vitest'
import { createAiLayer } from '../../../src/main/ai/layer'
import { makeFakes, readLog, tmpLog } from './helpers'

const MARKER = 'ZZ-UNIQUE-MARKER-9f3a'

describe('ai log (FR-AI-07)', () => {
  it('records metadata and token usage, never input or output text', async () => {
    const f = makeFakes()
    f.claudeReply = () => `answer containing ${MARKER}`
    f.localReply = (p) => (p.includes('<text>') ? 'neutral calm words only' : `local answer ${MARKER}`)
    const logPath = await tmpLog()
    const layer = createAiLayer({ settings: { localModel: 'qwen3:8b' }, logPath, fetch: f.fetch, execFile: f.execFile })
    await layer.run({ task: 'plan-generation', input: [{ source: 'thought', text: `private ${MARKER} text` }] })
    await layer.run({ task: 'command-parse', input: [{ source: 'command', text: `open ${MARKER}` }] })
    f.mode.claude = 'missing'
    await layer.run({ task: 'chat-title', input: [{ source: 'instruction', text: MARKER }] })
    const raw = await readLog(logPath, 3)
    expect(raw).not.toContain(MARKER)
    const lines = raw
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toMatchObject({ task: 'plan-generation', provider: 'claude', ok: true, tokensIn: 11, tokensOut: 7 })
    expect(lines[1]).toMatchObject({ task: 'command-parse', provider: 'local', ok: true })
    expect(lines[2]).toMatchObject({ task: 'chat-title', provider: 'claude', ok: false, error: 'unavailable' })
    const allowed = ['time', 'task', 'provider', 'durationMs', 'ok', 'error', 'tokensIn', 'tokensOut']
    for (const l of lines) {
      expect(typeof l.durationMs).toBe('number')
      expect(Object.keys(l).every((k) => allowed.includes(k))).toBe(true)
    }
  })
})
