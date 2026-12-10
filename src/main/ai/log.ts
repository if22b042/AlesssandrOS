import * as fs from 'node:fs/promises'
import { dirname } from 'node:path'
import type { AiTaskType, Provider } from './AiLayer'

/**
 * FR-AI-07. The entry type has no field that can carry prompt, input or output text: only enumerable metadata.
 * `error` is a short machine code ('unavailable', 'privacy', 'timeout', ...), never a message built from content.
 */
export interface AiLogEntry {
  time: string
  task: AiTaskType
  provider: Provider
  durationMs: number
  ok: boolean
  error?: string
  /** Fallback model name (metadata only). */
  model?: string
  tokensIn?: number
  tokensOut?: number
}

export interface AiLog {
  append(entry: AiLogEntry): void
  /** Resolves when everything appended so far has been written (for shutdown and tests). */
  flush(): Promise<void>
}

export function createAiLog(path: string): AiLog {
  let chain: Promise<void> = Promise.resolve()
  return {
    append(e) {
      // Rebuilt field by field so that stray extra properties on a caller's object can never be serialised.
      const line = JSON.stringify({
        time: e.time,
        task: e.task,
        provider: e.provider,
        durationMs: e.durationMs,
        ok: e.ok,
        error: e.error,
        model: e.model,
        tokensIn: e.tokensIn,
        tokensOut: e.tokensOut,
      })
      chain = chain
        .then(async () => {
          await fs.mkdir(dirname(path), { recursive: true })
          await fs.appendFile(path, `${line}\n`, 'utf8')
        })
        .catch(() => undefined) // logging must never break an AI call
    },
    flush: () => chain,
  }
}
