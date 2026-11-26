import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { isoDateSchema, isoDateTimeSchema } from '../../shared/types'
import type { TitoRecorder, TitoSample } from '../../tito/TitoRecorder'
import { parsePayload, readFileOrNull, viennaDay, type Handle } from './util'

const segmentsSchema = z.strictObject({ date: isoDateSchema })
const sampleSchema = z.object({
  device: z.string().min(1),
  process: z.string(),
  title: z.string(),
  start: isoDateTimeSchema,
  end: isoDateTimeSchema,
  idle: z.boolean(),
})

export interface TitoDeps {
  handle: Handle
  dataRoot: string
  tito: Pick<TitoRecorder, 'state' | 'pause' | 'resume'>
  /** Lists device sub-folders of `<data>/tito`; injectable for tests. */
  listDevices?: (titoDir: string) => Promise<string[]>
  read?: (path: string) => Promise<string | null>
}

async function nodeListDevices(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)
  } catch {
    return []
  }
}

/** Samples of one Vienna day from every device's file; malformed lines and samples of other dates are dropped. */
export async function titoSegments(dataRoot: string, date: string, listDevices = nodeListDevices, read = readFileOrNull): Promise<TitoSample[]> {
  const dir = join(dataRoot, 'tito')
  const out: TitoSample[] = []
  for (const device of await listDevices(dir)) {
    if (device.includes('..') || /[\\/]/.test(device)) continue
    const raw = await read(join(dir, device, `${date}.jsonl`))
    if (!raw) continue
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue
      let json: unknown
      try {
        json = JSON.parse(line)
      } catch {
        continue
      }
      const parsed = sampleSchema.safeParse(json)
      if (!parsed.success || viennaDay(parsed.data.start) !== date) continue
      out.push(parsed.data)
    }
  }
  return out.sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
}

export function registerTito({ handle, dataRoot, tito, listDevices, read }: TitoDeps): void {
  handle(CHANNELS.tito.state, () => tito.state())
  handle(CHANNELS.tito.pause, () => {
    tito.pause()
    return tito.state()
  })
  handle(CHANNELS.tito.resume, () => {
    tito.resume()
    return tito.state()
  })
  handle(CHANNELS.tito.segments, async (payload) => {
    const { date } = parsePayload(CHANNELS.tito.segments, segmentsSchema, payload)
    return titoSegments(dataRoot, date, listDevices, read)
  })
}
