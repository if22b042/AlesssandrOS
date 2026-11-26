import { spawn } from 'node:child_process'
import { mkdirSync, openSync } from 'node:fs'
import path from 'node:path'
import type { ActionResult, ExecFileLike, FetchLike, Project } from './types'

/** FR-FAB-04: any HTTP response counts as up. */
export async function checkUrl(url: string, fetchFn: FetchLike, timeoutMs = 1500): Promise<'up' | 'down'> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    await Promise.race([
      fetchFn(url, { signal: ctl.signal, method: 'GET' }),
      new Promise<never>((_, reject) => {
        ctl.signal.addEventListener('abort', () => reject(new Error('timeout')))
      }),
    ])
    return 'up'
  } catch {
    return 'down'
  } finally {
    clearTimeout(timer)
  }
}

/** Splits a command line into tokens, honouring double and single quotes. No shell features. */
export function parseCommand(command: string): string[] {
  const tokens: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  let has = false
  for (const ch of command.trim()) {
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      has = true
    } else if (/\s/.test(ch)) {
      if (has || cur) tokens.push(cur)
      cur = ''
      has = false
    } else {
      cur += ch
    }
  }
  if (has || cur) tokens.push(cur)
  return tokens
}

export interface SpawnPlan {
  file: string
  args: string[]
  windowsVerbatimArguments: boolean
}

const CMD_SHIMS = new Set(['npm', 'npx', 'yarn', 'pnpm', 'bun'])

/**
 * File + args for the start command. On Windows, .cmd/.bat files and npm-style shims run through
 * `cmd.exe /d /s /c` with the whole command as ONE argument. Nothing else is interpolated into a shell string.
 */
export function planSpawn(command: string, platform: NodeJS.Platform = process.platform): SpawnPlan | null {
  const tokens = parseCommand(command)
  const file = tokens[0]
  if (!file) return null
  const args = tokens.slice(1)
  if (platform === 'win32') {
    const base = path.win32.basename(file).toLowerCase().replace(/\.(cmd|bat|exe)$/, '')
    if (/\.(cmd|bat)$/i.test(file) || CMD_SHIMS.has(base)) {
      return { file: 'cmd.exe', args: ['/d', '/s', '/c', `"${command.trim()}"`], windowsVerbatimArguments: true }
    }
  }
  return { file, args, windowsVerbatimArguments: false }
}

export interface SpawnedProcess {
  pid: number | undefined
  onExit(cb: () => void): void
}

export type SpawnFn = (
  plan: SpawnPlan,
  options: { cwd: string; logPath: string },
) => SpawnedProcess

/** Real spawn: detached, no console window, stdout/stderr appended to the log file. */
export const nodeSpawn: SpawnFn = (plan, { cwd, logPath }) => {
  mkdirSync(path.dirname(logPath), { recursive: true })
  const fd = openSync(logPath, 'a')
  const child = spawn(plan.file, plan.args, {
    cwd,
    detached: true,
    windowsHide: true,
    windowsVerbatimArguments: plan.windowsVerbatimArguments,
    stdio: ['ignore', fd, fd],
  })
  child.on('error', () => undefined)
  child.unref()
  return {
    pid: child.pid,
    onExit: (cb) => {
      child.on('exit', cb)
    },
  }
}

export interface RunnerDeps {
  fetch: FetchLike
  execFile: ExecFileLike
  spawn: SpawnFn
  /** `<userData>` folder; logs go to `<userData>/projects/<id>.log`. */
  userDataDir: string
  platform?: NodeJS.Platform
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  startTimeoutMs?: number
  pollMs?: number
}

export class ProjectRunner {
  private readonly pids = new Map<string, number>()

  constructor(private readonly deps: RunnerDeps) {}

  isTracked(id: string): boolean {
    return this.pids.has(id)
  }

  status(p: Project): Promise<'up' | 'down'> {
    return p.url ? checkUrl(p.url, this.deps.fetch) : Promise.resolve('down')
  }

  async startProject(p: Project): Promise<ActionResult> {
    if (!p.startCommand) return { ok: false, message: 'No start command set' }
    if (p.url && (await checkUrl(p.url, this.deps.fetch)) === 'up') return { ok: true, message: 'Already running' }
    const plan = planSpawn(p.startCommand, this.deps.platform)
    if (!plan) return { ok: false, message: 'Start command is empty' }
    const logPath = path.join(this.deps.userDataDir, 'projects', `${p.id}.log`)
    let proc: SpawnedProcess
    try {
      proc = this.deps.spawn(plan, { cwd: p.folder, logPath })
    } catch (e) {
      return { ok: false, message: `Could not start: ${(e as Error).message}` }
    }
    if (proc.pid === undefined) return { ok: false, message: 'Could not start the command' }
    const pid = proc.pid
    this.pids.set(p.id, pid)
    let exited = false
    proc.onExit(() => {
      exited = true
      if (this.pids.get(p.id) === pid) this.pids.delete(p.id)
    })
    if (!p.url) return { ok: true, message: 'Started' }
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
    const now = this.deps.now ?? Date.now
    const deadline = now() + (this.deps.startTimeoutMs ?? 60_000)
    const pollMs = this.deps.pollMs ?? 1000
    while (now() < deadline) {
      if ((await checkUrl(p.url, this.deps.fetch)) === 'up') return { ok: true, message: 'Running' }
      if (exited) return { ok: false, message: `The command stopped early; see ${logPath}` }
      await sleep(pollMs)
    }
    return { ok: false, message: `Not answering after ${Math.round((this.deps.startTimeoutMs ?? 60_000) / 1000)} s; see ${logPath}` }
  }

  async stopProject(p: Project): Promise<ActionResult> {
    const pid = this.pids.get(p.id)
    if (pid === undefined) return { ok: false, message: 'Not started from here' }
    try {
      if ((this.deps.platform ?? process.platform) === 'win32') {
        await this.deps.execFile('taskkill', ['/pid', String(pid), '/T', '/F'])
      } else {
        process.kill(-pid, 'SIGTERM')
      }
    } catch (e) {
      return { ok: false, message: `Could not stop: ${(e as Error).message}` }
    }
    this.pids.delete(p.id)
    return { ok: true, message: 'Stopped' }
  }
}
