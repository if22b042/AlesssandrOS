import { spawn } from 'node:child_process'
import { PROBE_SCRIPT } from './probe.ps1'
import type { ProbeResult } from './engine'

export interface PowerShellProbe {
  /** Take the latest probe result (single slot, cleared on read), or null if none arrived since. */
  (): ProbeResult | null
  stop(): void
}

export interface PowerShellProbeOptions {
  spawnFn?: typeof spawn
  retryMs?: number
  script?: string
}

export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

export function createPowerShellProbe(opts: PowerShellProbeOptions = {}): PowerShellProbe {
  const spawnFn = opts.spawnFn ?? spawn
  const retryMs = opts.retryMs ?? 5000
  const encoded = encodePowerShell(opts.script ?? PROBE_SCRIPT)
  let ps: ReturnType<typeof spawn> | null = null
  let latest: ProbeResult | null = null
  let buffer = ''
  let stopped = false
  let retry: ReturnType<typeof setTimeout> | null = null

  const scheduleRetry = (): void => {
    ps = null
    if (stopped || retry) return
    retry = setTimeout(() => {
      retry = null
      launch()
    }, retryMs)
  }

  const handleLine = (raw: string): void => {
    const line = (raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw).trim()
    if (line === '') return
    try {
      const obj = JSON.parse(line) as { process?: unknown; title?: unknown; idleMs?: unknown }
      const idleMs = Number(obj.idleMs)
      if (!Number.isFinite(idleMs)) return
      latest = { process: String(obj.process ?? ''), title: String(obj.title ?? ''), idleMs }
    } catch {
      // ignore non-JSON lines
    }
  }

  function launch(): void {
    if (stopped) return
    let child: ReturnType<typeof spawn>
    try {
      child = spawnFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      })
    } catch {
      scheduleRetry()
      return
    }
    ps = child
    buffer = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      buffer += chunk
      let idx = buffer.indexOf('\n')
      while (idx >= 0) {
        handleLine(buffer.slice(0, idx))
        buffer = buffer.slice(idx + 1)
        idx = buffer.indexOf('\n')
      }
    })
    child.on('error', () => scheduleRetry())
    child.on('exit', () => scheduleRetry())
  }

  launch()

  const read = (() => {
    const r = latest
    latest = null
    return r
  }) as PowerShellProbe
  read.stop = () => {
    stopped = true
    if (retry) clearTimeout(retry)
    retry = null
    try {
      ps?.kill()
    } catch {
      // ignore
    }
    ps = null
  }
  return read
}
