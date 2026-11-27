import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ulid } from 'ulid'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registerTitoInsights, type TitoInsightsHandle } from '../../../src/main/tito-insights'
import { CHANNELS } from '../../../src/shared/ipc/channels'
import type { Block } from '../../../src/shared/types'
import { harness, tmpEnv, type Harness, type Tmp } from '../wiring/helpers'

const DEVICE = 'test-pc'
const T0 = Date.parse('2026-03-10T09:00:00+01:00')
const MIN = 60_000

let env: Tmp
let h: Harness
let clock = T0
let notes: string[]
let shown: number
let hidden: number
let insights: TitoInsightsHandle
let fullscreen = false
let processes = new Set<string>()
let root: string

const stamp = { created: '2026-03-01T00:00:00+01:00', updated: '2026-03-01T00:00:00+01:00', device: 'test-pc' }

async function addBlock(over: Partial<Block> = {}): Promise<Block> {
  const frontmatter: Block = {
    id: ulid(),
    type: 'block',
    ...stamp,
    title: 'Analysis 2',
    start: '2026-03-10T09:00:00+01:00',
    end: '2026-03-10T11:00:00+01:00',
    kind: 'study',
    outdoor: false,
    source: 'manual',
    status: 'planned',
    ...over,
  }
  await env.store.write({ frontmatter, body: '' })
  return frontmatter
}

/** Writes the newest recorder line, ending at the fake clock. */
async function record(process: string, title: string, idle = false): Promise<void> {
  const dir = join(root, 'tito', DEVICE)
  await mkdir(dir, { recursive: true })
  const sample = { device: DEVICE, process, title, start: new Date(clock - 60_000).toISOString(), end: new Date(clock).toISOString(), idle }
  await writeFile(join(dir, '2026-03-10.jsonl'), JSON.stringify(sample) + '\n', 'utf8')
}

async function tickMinutes(n: number, process = 'chrome', title = 'Cats - YouTube'): Promise<void> {
  for (let i = 0; i < n; i++) {
    clock += MIN
    await record(process, title)
    await insights.tick()
  }
}

beforeEach(async () => {
  env = await tmpEnv()
  root = join(env.dir, 'data')
  h = harness()
  clock = T0
  notes = []
  shown = 0
  hidden = 0
  fullscreen = false
  processes = new Set()
  insights = registerTitoInsights({
    handle: h.handle,
    store: env.store,
    dataRoot: root,
    device: DEVICE,
    notify: (title, body) => notes.push(`${title} | ${body}`),
    showNudge: () => {
      shown++
    },
    hideWindow: () => {
      hidden++
    },
    now: () => new Date(clock),
    processes: () => Promise.resolve(processes),
    fullscreen: () => Promise.resolve(fullscreen),
    autoStart: false,
  })
})

afterEach(async () => {
  insights.stop()
  await env.cleanup()
})

describe('tick (on-plan check and nudges)', () => {
  it('sends a notification after 5 minutes off-plan, then the full-screen nudge 10 minutes later', async () => {
    await addBlock()
    await tickMinutes(6) // the first tick starts the off-plan clock
    expect(notes).toEqual(['Study block: Analysis 2 | You have been on YouTube for 5 min.'])
    expect(shown).toBe(0)
    await tickMinutes(9)
    expect(shown).toBe(0)
    await tickMinutes(1)
    expect(shown).toBe(1)
    const view = (await h.call(CHANNELS.tito.nudgeState)) as { blockTitle: string; activity: string }
    expect(view).toMatchObject({ blockTitle: 'Analysis 2', activity: 'YouTube' })
  })

  it('stays silent when no block is active', async () => {
    await tickMinutes(20)
    expect(notes).toEqual([])
    expect(shown).toBe(0)
  })

  it('stays silent during a game block', async () => {
    await addBlock({ kind: 'game', title: 'FakeGame' })
    await tickMinutes(20)
    expect(notes).toEqual([])
    expect(shown).toBe(0)
  })

  it('stays silent while a Giacomo game process is running (BR-08)', async () => {
    await mkdir(join(root, 'games'), { recursive: true })
    await writeFile(join(root, 'games', 'registry.json'), JSON.stringify([{ id: 'g1', name: 'Fake Game', exePath: 'C:\\Games\\FakeGame.exe' }]), 'utf8')
    processes = new Set(['fakegame'])
    await addBlock()
    await tickMinutes(20)
    expect(notes).toEqual([])
    expect(shown).toBe(0)
  })

  it('stays silent over another full-screen app (BR-08)', async () => {
    fullscreen = true
    await addBlock()
    await tickMinutes(20)
    expect(notes).toEqual([])
    expect(shown).toBe(0)
  })

  it('stays silent on on-plan work', async () => {
    await addBlock()
    await tickMinutes(20, 'AcroRd32', 'lecture.pdf')
    expect(notes).toEqual([])
  })

  it('snoozing a block silences it and hides the window', async () => {
    await addBlock()
    await tickMinutes(16)
    expect(shown).toBe(1)
    await h.call(CHANNELS.tito.nudgeAction, { action: 'snooze' })
    expect(hidden).toBe(1)
    expect(await h.call(CHANNELS.tito.nudgeState)).toBeNull()
    await tickMinutes(30)
    expect(notes).toHaveLength(1)
    expect(shown).toBe(1)
  })

  it('"Back to it" hides the window and restarts the clock', async () => {
    await addBlock()
    await tickMinutes(16)
    await h.call(CHANNELS.tito.nudgeAction, { action: 'back' })
    expect(hidden).toBe(1)
    await tickMinutes(6)
    expect(notes).toHaveLength(2)
  })

  it('rejects an unknown action', async () => {
    await expect(h.call(CHANNELS.tito.nudgeAction, { action: 'delete' })).rejects.toThrow(/invalid request/)
  })
})

describe('channels', () => {
  it('tito:current reports the newest sample without its title', async () => {
    await record('chrome', 'Secret page - YouTube')
    const current = (await h.call(CHANNELS.tito.current)) as Record<string, unknown>
    expect(current).toMatchObject({ app: 'chrome', site: 'youtube', category: 'Video', idle: false })
    expect(JSON.stringify(current)).not.toContain('Secret')
  })

  it('tito:current is null before anything is recorded', async () => {
    expect(await h.call(CHANNELS.tito.current)).toBeNull()
  })

  it('tito:summary totals the day and honours a recategorisation', async () => {
    const dir = join(root, 'tito', DEVICE)
    await mkdir(dir, { recursive: true })
    const lines = [
      { device: DEVICE, process: 'chrome', title: 'Cats - YouTube', start: '2026-03-10T09:00:00+01:00', end: '2026-03-10T09:30:00+01:00', idle: false },
      { device: DEVICE, process: 'code', title: 'a.ts', start: '2026-03-10T09:30:00+01:00', end: '2026-03-10T09:40:00+01:00', idle: false },
    ]
    await writeFile(join(dir, '2026-03-10.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8')
    const first = (await h.call(CHANNELS.tito.summary, { from: '2026-03-10', to: '2026-03-10' })) as { activeMinutes: number; categories: { label: string; minutes: number }[] }
    expect(first.activeMinutes).toBe(40)
    expect(first.categories[0]).toEqual({ label: 'Video', minutes: 30 })

    await h.call(CHANNELS.tito.recategorise, { kind: 'site', name: 'YouTube', category: 'Study' })
    const stored = JSON.parse(await readFile(join(root, 'tito', 'categories.json'), 'utf8')) as { sites: Record<string, string> }
    expect(stored.sites).toEqual({ youtube: 'Study' })
    const second = (await h.call(CHANNELS.tito.summary, { from: '2026-03-10', to: '2026-03-10' })) as { categories: { label: string }[] }
    expect(second.categories[0]?.label).toBe('Study')

    const removed = (await h.call(CHANNELS.tito.recategorise, { kind: 'site', name: 'youtube', category: null })) as { mappings: { sites: object } }
    expect(removed.mappings.sites).toEqual({})
  })

  it('tito:summary refuses a bad range', async () => {
    await expect(h.call(CHANNELS.tito.summary, { from: '2026-03-11', to: '2026-03-10' })).rejects.toThrow(/after/)
    await expect(h.call(CHANNELS.tito.summary, { from: 'x', to: 'y' })).rejects.toThrow(/invalid request/)
  })
})
