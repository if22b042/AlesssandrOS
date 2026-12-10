import { describe, expect, it, vi } from 'vitest'
import type { AiLayer } from '../../../src/main/ai/AiLayer'
import { MAX_INPUT_BYTES, createAiHandlers, parseAiRequest } from '../../../src/main/ai/validate'

const layer = (): AiLayer => ({
  run: vi.fn(async () => ({ ok: true, provider: 'local' as const, output: 'x', durationMs: 1 })),
  schedule: vi.fn(),
  status: vi.fn(() => ({ local: { queued: 0 }, claude: { queued: 0 }, fallback: { active: false } })),
})

describe('ai IPC validation', () => {
  it('accepts a well-formed request (unknown source strings are allowed; the gate treats them as private)', () => {
    expect(parseAiRequest({ task: 'chat-title', input: [{ source: 'anything', text: 'hi' }] })).toEqual({
      task: 'chat-title',
      input: [{ source: 'anything', text: 'hi' }],
    })
  })

  it.each([
    ['unknown task', { task: 'hack', input: [] }],
    ['inherited task name', { task: 'toString', input: [] }],
    ['no task', { input: [] }],
    ['input not an array', { task: 'chat-title', input: 'text' }],
    ['part not an object', { task: 'chat-title', input: ['text'] }],
    ['null part', { task: 'chat-title', input: [null] }],
    ['missing text', { task: 'chat-title', input: [{ source: 'code' }] }],
    ['non-string text', { task: 'chat-title', input: [{ source: 'code', text: 5 }] }],
    ['missing source', { task: 'chat-title', input: [{ text: 'a' }] }],
    ['non-string source', { task: 'chat-title', input: [{ source: 1, text: 'a' }] }],
    ['payload not an object', 'x'],
    ['null payload', null],
  ])('rejects %s', (_n, payload) => {
    expect(() => parseAiRequest(payload)).toThrow(/^ai:run:/)
  })

  it('rejects oversized input (sum over all parts, bytes not characters)', () => {
    const half = 'a'.repeat(MAX_INPUT_BYTES / 2 + 1)
    expect(() =>
      parseAiRequest({
        task: 'chat-title',
        input: [
          { source: 'code', text: half },
          { source: 'code', text: half },
        ],
      }),
    ).toThrow(/too large/)
    expect(() => parseAiRequest({ task: 'chat-title', input: [{ source: 'code', text: 'é'.repeat(MAX_INPUT_BYTES / 2 + 1) }] })).toThrow(/too large/)
    expect(() => parseAiRequest({ task: 'chat-title', input: [{ source: 'code', text: 'a'.repeat(MAX_INPUT_BYTES) }] })).not.toThrow()
  })

  it('handlers validate before calling the layer, and expose status', async () => {
    const l = layer()
    const h = createAiHandlers(l)
    await expect(h.run({ task: 'nope', input: [] })).rejects.toThrow()
    expect(l.run).not.toHaveBeenCalled()
    await expect(h.run({ task: 'chat-title', input: [] })).resolves.toMatchObject({ ok: true })
    expect(h.status()).toEqual({ local: { queued: 0 }, claude: { queued: 0 }, fallback: { active: false } })
  })
})
