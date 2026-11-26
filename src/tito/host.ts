import { TitoEngine, type ProbeResult } from './engine'
import type { TitoState } from './TitoRecorder'

export interface HostPort {
  on(event: 'message', listener: (event: unknown) => void): void
  postMessage(message: unknown): void
}

export interface TitoHostDeps {
  port: HostPort
  createProbe: () => { (): ProbeResult | null; stop(): void }
  exit: (code: number) => void
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x)) : []
}

/**
 * Child-process controller: nothing is created or written until the `init` message
 * (dataRoot, device, exclude) arrives from the parent.
 */
export function attachTitoHost(deps: TitoHostDeps): { shutdown: () => void } {
  let engine: TitoEngine | null = null
  let probe: ReturnType<TitoHostDeps['createProbe']> | null = null
  let wantPaused = false
  let pendingExclude: string[] | null = null

  const post = (state: TitoState): void => {
    try {
      deps.port.postMessage({ state })
    } catch {
      // parent gone
    }
  }

  const shutdown = (): void => {
    probe?.stop()
  }

  deps.port.on('message', (event: unknown) => {
    const ev = event as { data?: unknown } | null
    const msg = ev && typeof ev === 'object' && 'data' in ev ? ev.data : event
    if (!msg || typeof msg !== 'object') return
    const m = msg as { cmd?: unknown; dataRoot?: unknown; device?: unknown; exclude?: unknown }
    switch (m.cmd) {
      case 'init': {
        if (engine) return
        if (typeof m.dataRoot !== 'string' || m.dataRoot === '') return
        if (typeof m.device !== 'string' || m.device === '') return
        probe = deps.createProbe()
        engine = new TitoEngine({
          dataRoot: m.dataRoot,
          device: m.device,
          exclude: pendingExclude ?? strings(m.exclude),
          probe,
          onState: post,
        })
        engine.start()
        if (wantPaused) engine.pause()
        break
      }
      case 'pause':
        wantPaused = true
        engine?.pause()
        break
      case 'resume':
        wantPaused = false
        engine?.resume()
        break
      case 'set-exclude':
        if (engine) engine.setExclude(strings(m.exclude))
        else pendingExclude = strings(m.exclude)
        break
      case 'stop': {
        shutdown()
        const done = engine ? engine.stop() : Promise.resolve()
        void done.finally(() => {
          if (!engine) post('stopped')
          deps.exit(0)
        })
        break
      }
      default:
        break
    }
  })

  return { shutdown }
}
