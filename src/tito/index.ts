export type * from './TitoRecorder'
export type * from './engine'
export { formatVienna, viennaDate, startOfDayMs, isExcluded, splitAtMidnights, createTitoEngine, TitoEngine } from './engine'
export { createPowerShellProbe, encodePowerShell } from './probe'
export { attachTitoHost } from './host'

import type { TitoRecorder, TitoState } from './TitoRecorder'
import type { ChildLike } from './engine'

export interface TitoStartOpts {
  dataRoot: string
  device: string
  exclude: string[]
  forkPath: string
  fork?: (path: string) => ChildLike
}

export interface TitoHandle extends TitoRecorder {
  setExclude(exclude: string[]): void
}

export function startTito(opts: TitoStartOpts): TitoHandle {
  const fork = opts.fork
  if (!fork) throw new Error('startTito requires an injected fork function')

  let child: ChildLike | null = null
  let state: TitoState = 'stopped'
  let paused = false
  let exclude = [...opts.exclude]
  let stoppedByUser = false
  const restartTimes: number[] = []
  let restartTimer: ReturnType<typeof setTimeout> | null = null

  const now = (): number => Date.now()

  const scheduleRestart = (): void => {
    const t = now()
    while (restartTimes.length > 0 && t - restartTimes[0]! >= 10 * 60 * 1000) restartTimes.shift()
    if (restartTimes.length >= 5) {
      state = 'stopped'
      console.error('Tito: too many restarts; stopping')
      return
    }
    restartTimes.push(t)
    if (restartTimer) clearTimeout(restartTimer)
    restartTimer = setTimeout(() => {
      restartTimer = null
      if (!stoppedByUser) spawn()
    }, 5000)
  }

  const spawn = (): void => {
    if (stoppedByUser) return
    try {
      child = fork(opts.forkPath)
    } catch {
      child = null
      scheduleRestart()
      return
    }
    if (!child) {
      scheduleRestart()
      return
    }
    const me = child
    try {
      me.postMessage({ cmd: 'init', dataRoot: opts.dataRoot, device: opts.device, exclude })
      if (paused) me.postMessage({ cmd: 'pause' })
    } catch {
      // ignore
    }
    let exited = false
    const handleExit = (): void => {
      if (exited) return
      exited = true
      if (child === me) child = null
      if (stoppedByUser) return
      scheduleRestart()
    }
    const attach = (event: string, cb: (...args: unknown[]) => void): void => {
      const c = child as { on?: (e: string, l: (...a: unknown[]) => void) => void; once?: (e: string, l: (...a: unknown[]) => void) => void; addEventListener?: (e: string, l: (...a: unknown[]) => void) => void }
      if (typeof c?.on === 'function') c.on(event, cb)
      else if (typeof c?.once === 'function') c.once(event, cb)
      else if (typeof c?.addEventListener === 'function') c.addEventListener(event, cb)
    }
    try {
      attach('message', (msg: unknown) => {
        if (msg && typeof msg === 'object' && 'state' in (msg as Record<string, unknown>)) {
          state = (msg as { state: TitoState }).state
        }
      })
    } catch {
      /* ignore */
    }
    try {
      attach('exit', handleExit)
      attach('close', handleExit)
    } catch {
      /* ignore */
    }
  }

  const handle: TitoHandle = {
    start: async () => {
      if (stoppedByUser === false && child !== null) return
      stoppedByUser = false
      paused = false
      state = 'running'
      spawn()
      return
    },
    stop: async () => {
      stoppedByUser = true
      if (restartTimer) {
        clearTimeout(restartTimer)
        restartTimer = null
      }
      if (child) {
        try {
          child.postMessage({ cmd: 'stop' })
        } catch {
          // ignore
        }
      }
      state = 'stopped'
      child = null
      return
    },
    pause: () => {
      paused = true
      state = 'paused'
      if (child) {
        try {
          child.postMessage({ cmd: 'pause' })
        } catch {
          // ignore
        }
      }
    },
    resume: () => {
      paused = false
      state = 'running'
      if (child) {
        try {
          child.postMessage({ cmd: 'resume' })
        } catch {
          // ignore
        }
      }
    },
    state: () => state,
    setExclude: (list: string[]) => {
      exclude = [...list]
      if (child) {
        try {
          child.postMessage({ cmd: 'set-exclude', exclude })
        } catch {
          // ignore
        }
      }
    },
  }

  return handle
}
