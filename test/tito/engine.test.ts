import type { ChildLike } from '../../src/tito/engine'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TitoEngine, formatVienna, viennaDate, isExcluded, startTito } from '../../src/tito'

let root: string
let now: number
const device = 'test-device'

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'tito-'))
  now = 1_700_000_000_000
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
  vi.useRealTimers()
})

function engine(extra: Record<string, unknown> = {}): TitoEngine {
  return new TitoEngine({
    dataRoot: root,
    device,
    exclude: [],
    now: () => now,
    probeIntervalMs: 0,
    flushIntervalMs: 0,
    ...extra,
  })
}

interface Sample { device: string; process: string; title: string; start: string; end: string; idle: boolean }
async function readLines(date: string): Promise<Sample[]> {
  const file = join(root, 'tito', device, `${date}.jsonl`)
  try {
    const raw = await fs.readFile(file, 'utf8')
    return raw.trim() === '' ? [] : raw.trim().split('\n').map((l) => JSON.parse(l))
  } catch {
    return []
  }
}

describe('TitoEngine segments', () => {
  it('merges consecutive identical probes into one segment', async () => {
    const e = engine()
    e.start()
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, now)
    now += 5000
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, now)
    now += 5000
    await e.stop()
    const lines = await readLines(viennaDate(1_700_000_000_000))
    expect(lines).toHaveLength(1)
    expect(lines[0]!.start).toBe(formatVienna(1_700_000_000_000))
    expect(lines[0]!.end).toBe(formatVienna(1_700_000_010_000))
  })

  it('splits on process change', async () => {
    const e = engine()
    e.start()
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, now)
    now += 5000
    await e.handleProbe({ process: 'code', title: 'main.ts', idleMs: 0 }, now)
    now += 5000
    await e.stop()
    const lines = await readLines(viennaDate(1_700_000_000_000))
    expect(lines).toHaveLength(2)
    expect(lines[0]!.process).toBe('chrome')
    expect(lines[1]!.process).toBe('code')
  })

  it('splits on title change', async () => {
    const e = engine()
    e.start()
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, now)
    now += 5000
    await e.handleProbe({ process: 'chrome', title: 'Docs', idleMs: 0 }, now)
    now += 5000
    await e.stop()
    const lines = await readLines(viennaDate(1_700_000_000_000))
    expect(lines).toHaveLength(2)
  })

  it('splits on idle-state change', async () => {
    const e = engine()
    e.start()
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, now)
    now += 5000
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 180000 }, now)
    now += 5000
    await e.stop()
    const lines = await readLines(viennaDate(1_700_000_000_000))
    expect(lines).toHaveLength(2)
    expect(lines[1]!.idle).toBe(true)
  })
})

describe('TitoEngine idle threshold', () => {
  it('treats exactly 3 minutes as idle', async () => {
    expect(isExcluded('p', 't', [])).toBe(false)
    const e = engine()
    e.start()
    await e.handleProbe({ process: 'p', title: 't', idleMs: 180000 }, now)
    now += 1000
    await e.stop()
    const lines = await readLines(viennaDate(1_700_000_000_000))
    expect(lines[0]!.idle).toBe(true)
  })

  it('treats 179999 ms as not idle', async () => {
    const e = engine()
    e.start()
    await e.handleProbe({ process: 'p', title: 't', idleMs: 179999 }, now)
    now += 1000
    await e.stop()
    const lines = await readLines(viennaDate(1_700_000_000_000))
    expect(lines[0]!.idle).toBe(false)
  })
})

describe('TitoEngine exclude', () => {
  it('excludes by process name (case-insensitive, without .exe)', async () => {
    const e = new TitoEngine({ dataRoot: root, device, exclude: ['Chrome', 'code.exe'], now: () => now, probeIntervalMs: 0, flushIntervalMs: 0 })
    e.start()
    await e.handleProbe({ process: 'chrome.exe', title: 'Gmail', idleMs: 0 }, now)
    now += 1000
    await e.stop()
    const lines = await readLines(viennaDate(1_700_000_000_000))
    expect(lines[0]!.title).toBe('excluded')
  })

  it('excludes by title: pattern (case-insensitive substring)', async () => {
    const e = new TitoEngine({ dataRoot: root, device, exclude: ['title:Secret'], now: () => now, probeIntervalMs: 0, flushIntervalMs: 0 })
    e.start()
    await e.handleProbe({ process: 'firefox', title: 'My secret page', idleMs: 0 }, now)
    now += 1000
    await e.stop()
    const lines = await readLines(viennaDate(1_700_000_000_000))
    expect(lines[0]!.title).toBe('excluded')
  })
})

describe('TitoEngine midnight split', () => {
  it('splits a segment across a Vienna midnight into two daily files', async () => {
    // Pick a DST date (CEST, 2027-07-15 -> 2027-07-16)
    const evening = new Date('2027-07-15T23:50:00+02:00').getTime()
    const morning = new Date('2027-07-16T01:10:00+02:00').getTime()
    now = evening
    const e = engine()
    e.start()
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, evening)
    now = morning
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, morning)
    now = morning + 1000
    await e.stop()
    const day1 = viennaDate(evening)
    const day2 = viennaDate(morning)
    expect(day1).not.toBe(day2)
    const l1 = await readLines(day1)
    const l2 = await readLines(day2)
    expect(l1).toHaveLength(1)
    expect(l2).toHaveLength(1)
    expect(l1[0]!.end.slice(0, 10)).toBe(day2)
    expect(l2[0]!.start.slice(0, 10)).toBe(day2)
  })
})

describe('TitoEngine 60s flush', () => {
  it('flushes an open segment at least every 60s', async () => {
    vi.useFakeTimers()
    const base = 1_700_000_000_000
    now = base
    const e = new TitoEngine({
      dataRoot: root,
      device,
      exclude: [],
      now: () => now,
      probeIntervalMs: 0,
      flushIntervalMs: 60_000,
    })
    e.start()
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, base)
    // advance wall clock and timers
    now = base + 60_000
    await vi.advanceTimersByTimeAsync(60_000)
    now = base + 65_000
    await e.stop()
    const lines = await readLines(viennaDate(base))
    expect(lines.length).toBeGreaterThanOrEqual(2)
  })
})

describe('TitoEngine pause/resume', () => {
  it('records nothing while paused', async () => {
    const e = engine()
    e.start()
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, now)
    now += 5000
    e.pause()
    now += 5000
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, now)
    now += 5000
    e.resume()
    now += 5000
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, now)
    now += 5000
    await e.stop()
    const lines = await readLines(viennaDate(1_700_000_000_000))
    // first segment closed at pause; second after resume; paused probe should not create a segment
    expect(lines).toHaveLength(2)
  })
})

describe('startTito restart policy', () => {
  it('stops after 5 restarts within 10 minutes', async () => {
    vi.useFakeTimers()
    type FakeChild = ChildLike & { emit: (event: string, ...args: unknown[]) => void }
    const children: FakeChild[] = []
    const fork = vi.fn((_path: string) => {
      const listeners: Record<string, ((...args: unknown[]) => void)[]> = {}
      const child: FakeChild = {
        postMessage: vi.fn(),
        on(event: string, cb: (...args: unknown[]) => void) {
          (listeners[event] ??= []).push(cb)
        },
        emit(event: string, ...args: unknown[]) {
          listeners[event]?.forEach((cb) => cb(...args))
        },
      }
      children.push(child)
      return child
    }) as unknown as (path: string) => import('../../src/tito').ChildLike
    const handle = startTito({ dataRoot: root, device, exclude: [], forkPath: '/tmp/tito.js', fork })
    await handle.start()
    expect(fork).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 5; i++) {
      children[children.length - 1]!.emit('exit', 1)
      await vi.advanceTimersByTimeAsync(5000)
    }
    expect(fork).toHaveBeenCalledTimes(6)

    children[children.length - 1]!.emit('exit', 1)
    // no restart scheduled
    await vi.advanceTimersByTimeAsync(5000)
    expect(fork).toHaveBeenCalledTimes(6)
    expect(handle.state()).toBe('stopped')
  })
})

describe('timestamps', () => {
  it('are valid ISO with a whole-minute Vienna offset for sub-second clocks', () => {
    const winter = new Date('2027-01-15T10:00:00Z').getTime() + 998
    const summer = new Date('2027-07-15T10:00:00Z').getTime() + 1
    for (const ms of [winter, summer, winter + 1, summer + 999]) {
      const s = formatVienna(ms)
      expect(s).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/)
      expect(Number.isNaN(Date.parse(s))).toBe(false)
      expect(Math.abs(Date.parse(s) - ms)).toBeLessThan(1000)
    }
    expect(formatVienna(winter)).toMatch(/\+01:00$/)
    expect(formatVienna(summer)).toMatch(/\+02:00$/)
  })
})

describe('TitoEngine no foreground window', () => {
  it('closes the open segment and records nothing for an empty process', async () => {
    const e = engine()
    e.start()
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, now)
    now += 5000
    await e.handleProbe({ process: '', title: '', idleMs: 0 }, now)
    now += 5000
    await e.handleProbe({ process: '', title: '', idleMs: 0 }, now)
    await e.stop()
    const lines = await readLines(viennaDate(1_700_000_000_000))
    expect(lines).toHaveLength(1)
    expect(lines[0]!.process).toBe('chrome')
  })
})

describe('TitoEngine midnight split everywhere', () => {
  it('flush timer just after midnight splits the segment into two days', async () => {
    vi.useFakeTimers()
    const evening = new Date('2027-07-15T23:59:30+02:00').getTime()
    now = evening
    const e = engine({ flushIntervalMs: 60_000 })
    e.start()
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, evening)
    now = evening + 60_500
    await vi.advanceTimersByTimeAsync(60_000)
    await e.stop()
    const l1 = await readLines('2027-07-15')
    const l2 = await readLines('2027-07-16')
    expect(l1).toHaveLength(1)
    expect(l1[0]!.end).toMatch(/^2027-07-16T00:00:00\+02:00$/)
    expect(l2.length).toBeGreaterThanOrEqual(1)
    expect(l2[0]!.start).toMatch(/^2027-07-16T00:00:00\+02:00$/)
  })

  it('a 30-hour gap splits into three daily files', async () => {
    const start = new Date('2027-07-15T22:00:00+02:00').getTime()
    now = start
    const e = engine()
    e.start()
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, start)
    now = start + 30 * 3_600_000
    await e.flush()
    await e.stop()
    expect(await readLines('2027-07-15')).toHaveLength(1)
    expect(await readLines('2027-07-16')).toHaveLength(1)
    expect(await readLines('2027-07-17')).toHaveLength(1)
  })

  it('pause across midnight also splits', async () => {
    const start = new Date('2027-07-15T23:00:00+02:00').getTime()
    now = start
    const e = engine()
    e.start()
    await e.handleProbe({ process: 'chrome', title: 'Gmail', idleMs: 0 }, start)
    now = start + 2 * 3_600_000
    e.pause()
    await e.stop()
    expect(await readLines('2027-07-15')).toHaveLength(1)
    expect(await readLines('2027-07-16')).toHaveLength(1)
  })
})

describe('TitoEngine probe slot', () => {
  it('discards probe results seen while paused and uses only the latest after resume', async () => {
    vi.useFakeTimers()
    now = 1_700_000_000_000
    let slot: { process: string; title: string; idleMs: number } | null = null
    const probe = vi.fn(() => {
      const r = slot
      slot = null
      return r
    })
    const e = engine({ probe, probeIntervalMs: 5000 })
    e.start()
    e.pause()
    slot = { process: 'old', title: 'old', idleMs: 0 }
    now += 5000
    await vi.advanceTimersByTimeAsync(5000)
    expect(probe).toHaveBeenCalledTimes(1)
    expect(slot).toBeNull()
    e.resume()
    slot = { process: 'new', title: 'new', idleMs: 0 }
    now += 5000
    await vi.advanceTimersByTimeAsync(5000)
    now += 5000
    await e.stop()
    const lines = await readLines(viennaDate(1_700_000_000_000))
    expect(lines.map((l) => l.process)).toEqual(['new'])
  })
})

describe('TitoEngine sleep gap', () => {
  it('ends the open segment at the last probe when probes stop (PC asleep)', async () => {
    vi.useFakeTimers()
    now = 1_700_000_000_000
    let slot: { process: string; title: string; idleMs: number } | null = null
    const probe = vi.fn(() => {
      const r = slot
      slot = null
      return r
    })
    const e = engine({ probe, probeIntervalMs: 5000 })
    e.start()
    for (let i = 0; i < 3; i++) {
      slot = { process: 'code', title: 'x', idleMs: 0 }
      now += 5000
      await vi.advanceTimersByTimeAsync(5000)
    }
    const lastSeen = now
    // PC sleeps for 2 hours: no probe results, then it wakes and the same app is still in front.
    now += 2 * 3_600_000
    slot = { process: 'code', title: 'x', idleMs: 0 }
    await vi.advanceTimersByTimeAsync(5000)
    now += 5000
    await e.stop()
    const lines = [...(await readLines(viennaDate(1_700_000_000_000))), ...(await readLines(viennaDate(now)))]
    const first = lines[0]!
    expect(Date.parse(first.end)).toBe(lastSeen)
    const total = lines.reduce((sum, l) => sum + (Date.parse(l.end) - Date.parse(l.start)), 0)
    expect(total).toBeLessThan(60_000)
  })
})

describe('child host init flow', () => {
  it('writes nothing before init, then records under <dataRoot>/tito/<device>/', async () => {
    const { attachTitoHost } = await import('../../src/tito')
    let handler: (e: unknown) => void = () => {}
    const posted: unknown[] = []
    let slot: { process: string; title: string; idleMs: number } | null = null
    const exit = vi.fn()
    vi.useFakeTimers()
    attachTitoHost({
      port: { on: (_e, l) => { handler = l }, postMessage: (m) => posted.push(m) },
      createProbe: () => Object.assign(() => { const r = slot; slot = null; return r }, { stop: vi.fn() }),
      exit,
    })
    slot = { process: 'chrome', title: 'Gmail', idleMs: 0 }
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await fs.readdir(root)).toEqual([])
    handler({ data: { cmd: 'init', dataRoot: root, device, exclude: [] } })
    slot = { process: 'chrome', title: 'Gmail', idleMs: 0 }
    await vi.advanceTimersByTimeAsync(5000)
    slot = { process: 'chrome', title: 'Gmail', idleMs: 0 }
    await vi.advanceTimersByTimeAsync(5000)
    handler({ data: { cmd: 'stop' } })
    await vi.advanceTimersByTimeAsync(10)
    vi.useRealTimers()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0))
    const files = await fs.readdir(join(root, 'tito', device))
    expect(files).toHaveLength(1)
    expect(posted).toContainEqual({ state: 'running' })
  })
})

describe('startTito pause survives restart', () => {
  it('re-sends pause after init to a respawned child and forwards set-exclude', async () => {
    vi.useFakeTimers()
    const sent: { cmd: string }[][] = []
    const kids: { emit: (e: string) => void }[] = []
    const fork = (() => {
      const listeners: Record<string, (() => void)[]> = {}
      const log: { cmd: string }[] = []
      sent.push(log)
      const c = {
        postMessage: (m: { cmd: string }) => log.push(m),
        on: (e: string, cb: () => void) => { (listeners[e] ??= []).push(cb) },
        emit: (e: string) => listeners[e]?.forEach((cb) => cb()),
      }
      kids.push(c)
      return c
    }) as unknown as (p: string) => import('../../src/tito').ChildLike
    const handle = startTito({ dataRoot: root, device, exclude: ['a'], forkPath: 'x', fork })
    await handle.start()
    handle.pause()
    kids[0]!.emit('exit')
    await vi.advanceTimersByTimeAsync(5000)
    expect(sent).toHaveLength(2)
    expect(sent[1]!.map((m) => m.cmd)).toEqual(['init', 'pause'])
    handle.setExclude(['b'])
    expect(sent[1]![2]).toEqual({ cmd: 'set-exclude', exclude: ['b'] })
    handle.resume()
    kids[1]!.emit('exit')
    await vi.advanceTimersByTimeAsync(5000)
    expect(sent[2]!.map((m) => m.cmd)).toEqual(['init'])
  })
})

describe('PowerShell probe spawn', () => {
  it('uses -EncodedCommand with the base64 UTF-16LE script and keeps only the latest line', async () => {
    const { createPowerShellProbe } = await import('../../src/tito')
    const { PROBE_SCRIPT } = await import('../../src/tito/probe.ps1')
    const { EventEmitter } = await import('node:events')
    const { PassThrough } = await import('node:stream')
    const calls: { args: string[]; opts: unknown }[] = []
    const stdout = new PassThrough()
    const ps = Object.assign(new EventEmitter(), { stdout, kill: vi.fn() })
    const spawnFn = ((_cmd: string, args: string[], opts: unknown) => {
      calls.push({ args, opts })
      return ps
    }) as unknown as typeof import('node:child_process').spawn
    const probe = createPowerShellProbe({ spawnFn })
    expect(calls).toHaveLength(1)
    const args = calls[0]!.args
    expect(args).toContain('-EncodedCommand')
    expect(args.join(' ')).not.toContain('Add-Type')
    const b64 = args[args.indexOf('-EncodedCommand') + 1]!
    expect(Buffer.from(b64, 'base64').toString('utf16le')).toBe(PROBE_SCRIPT)
    expect(PROBE_SCRIPT.startsWith('[Console]::OutputEncoding')).toBe(true)
    expect((calls[0]!.opts as { stdio: unknown[] }).stdio[0]).toBe('ignore')
    stdout.write('\uFEFF{"process":"a","title":"x","idleMs":1}\n{"process":"b","title":"\u00e4","idleMs":2}\n{"proc')
    await new Promise((r) => setTimeout(r, 10))
    expect(probe()).toEqual({ process: 'b', title: '\u00e4', idleMs: 2 })
    expect(probe()).toBeNull()
    probe.stop()
    expect(ps.kill).toHaveBeenCalled()
  })

  it('retries after a spawn error', async () => {
    vi.useFakeTimers()
    const { createPowerShellProbe } = await import('../../src/tito')
    const { EventEmitter } = await import('node:events')
    const spawnFn = vi.fn(() => Object.assign(new EventEmitter(), { stdout: null, kill: vi.fn() }))
    const probe = createPowerShellProbe({ spawnFn: spawnFn as unknown as typeof import('node:child_process').spawn, retryMs: 5000 })
    const first = spawnFn.mock.results[0]!.value as import('node:events').EventEmitter
    first.emit('error', new Error('ENOENT'))
    first.emit('exit')
    await vi.advanceTimersByTimeAsync(5000)
    expect(spawnFn).toHaveBeenCalledTimes(2)
    probe.stop()
  })
})
