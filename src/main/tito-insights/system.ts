import { execFile } from 'node:child_process'
import { encodePowerShell } from '../../tito/probe'
import { normaliseProcess } from '../../shared/rituals'

function run(file: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 1 << 20 }, (error, stdout) => resolve(error ? '' : stdout))
  })
}

/** Normalised names of running processes (`tasklist`, no shell). Empty when it cannot be read. */
export async function runningProcesses(): Promise<Set<string>> {
  if (process.platform !== 'win32') return new Set()
  const out = await run('tasklist.exe', ['/FO', 'CSV', '/NH'], 8000)
  const names = new Set<string>()
  for (const line of out.split('\n')) {
    const name = /^"([^"]+)"/.exec(line.trim())?.[1]
    if (name) names.add(normaliseProcess(name))
  }
  return names
}

const QUERY = `Add-Type -MemberDefinition '[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);' -Name Qs -Namespace Tito
$s = 0
[void][Tito.Qs]::SHQueryUserNotificationState([ref]$s)
$s`

/**
 * True when Windows reports a full-screen app or presentation in front (SHQueryUserNotificationState: 2 busy,
 * 3 full-screen Direct3D, 4 presentation). Only asked when a nudge is about to fire, never in a loop.
 */
export async function fullscreenAppInFront(): Promise<boolean> {
  if (process.platform !== 'win32') return false
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(QUERY)], 10_000)
  const state = Number(out.trim())
  return state === 2 || state === 3 || state === 4
}
