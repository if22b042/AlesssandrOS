import { watch } from 'chokidar'
import { join } from 'node:path'

/** FR-CLA-13: the files and folders whose changes alter the graph. */
export function setupPaths(claudeHome: string, projectDir?: string): string[] {
  const paths = [
    join(claudeHome, 'CLAUDE.md'),
    join(claudeHome, 'settings.json'),
    join(claudeHome, 'settings.local.json'),
    join(claudeHome, 'skills'),
    join(claudeHome, 'agents'),
    join(claudeHome, 'plugins'),
  ]
  if (projectDir) {
    paths.push(
      join(projectDir, 'CLAUDE.md'),
      join(projectDir, '.claude', 'settings.json'),
      join(projectDir, '.claude', 'settings.local.json'),
      join(projectDir, '.claude', 'skills'),
      join(projectDir, '.claude', 'agents'),
    )
  }
  return paths
}

export interface SetupWatcher {
  ready: Promise<void>
  close(): Promise<void>
}

/** Debounced: one `onChange` per burst of file events. Read-only. */
export function watchSetup(paths: string[], onChange: () => void, debounceMs = 250): SetupWatcher {
  const w = watch(paths, {
    ignoreInitial: true,
    depth: 8,
    awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 25 },
    ignored: /(^|[\\/])(node_modules|\.git)([\\/]|$)/,
  })
  let timer: NodeJS.Timeout | undefined
  const fire = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      onChange()
    }, debounceMs)
  }
  w.on('add', fire).on('change', fire).on('unlink', fire).on('addDir', fire).on('unlinkDir', fire)
  w.on('error', () => undefined)
  return {
    ready: new Promise<void>((resolve) => w.once('ready', () => resolve())),
    close: async () => {
      if (timer) clearTimeout(timer)
      timer = undefined
      await w.close()
    },
  }
}
