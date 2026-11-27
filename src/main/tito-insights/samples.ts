import { z } from 'zod'
import { isoDateTimeSchema } from '../../shared/types'
import type { TitoSample } from '../../tito/TitoRecorder'

const sampleSchema = z.object({
  device: z.string().min(1),
  process: z.string(),
  title: z.string(),
  start: isoDateTimeSchema,
  end: isoDateTimeSchema,
  idle: z.boolean(),
})

/** Parses a raw `.jsonl` day file; `bad` counts non-empty lines that are not valid samples. */
export function parseSamples(raw: string): { samples: TitoSample[]; bad: number } {
  const samples: TitoSample[] = []
  let bad = 0
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue
    try {
      const parsed = sampleSchema.safeParse(JSON.parse(line))
      if (parsed.success) samples.push(parsed.data)
      else bad++
    } catch {
      bad++
    }
  }
  return { samples, bad }
}

/** The newest sample of a day file (the last valid line), or null. */
export function newestSample(raw: string): TitoSample | null {
  const lines = raw.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (!line || line.trim() === '') continue
    const parsed = parseSamples(line).samples[0]
    if (parsed) return parsed
  }
  return null
}
