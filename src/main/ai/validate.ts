import type { AiInputSource, AiLayer, AiRequest, AiResult, AiStatus } from './AiLayer'
import { isAiTask } from './routing'

export const MAX_INPUT_BYTES = 200 * 1024

/**
 * Validates an untrusted renderer payload (NFR-SEC). Sources may be any string: unknown ones are legal here and
 * are treated as private by the gate. Throws a content-free Error.
 */
export function parseAiRequest(payload: unknown): AiRequest {
  if (typeof payload !== 'object' || payload === null) throw new Error('ai:run: request must be an object')
  const { task, input } = payload as { task?: unknown; input?: unknown }
  if (!isAiTask(task)) throw new Error('ai:run: unknown task')
  if (!Array.isArray(input)) throw new Error('ai:run: input must be an array of parts')
  let bytes = 0
  const parts = input.map((p: unknown) => {
    if (typeof p !== 'object' || p === null) throw new Error('ai:run: malformed part')
    const { source, text } = p as { source?: unknown; text?: unknown }
    if (typeof source !== 'string' || typeof text !== 'string') throw new Error('ai:run: malformed part')
    bytes += Buffer.byteLength(text, 'utf8')
    if (bytes > MAX_INPUT_BYTES) throw new Error('ai:run: input too large')
    return { source: source as AiInputSource, text }
  })
  return { task, input: parts }
}

/** Pure handlers behind the `ai:*` channels (registered in ipc.ts). */
export function createAiHandlers(layer: AiLayer): {
  run(payload: unknown): Promise<AiResult>
  status(): AiStatus
} {
  return {
    run: async (payload) => layer.run(parseAiRequest(payload)),
    status: () => layer.status(),
  }
}
