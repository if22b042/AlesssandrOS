export interface TouchEntry {
  name: string
  isDirectory: boolean
}

export interface TouchFs {
  readdir(dir: string): Promise<TouchEntry[]>
  /** mtime in ms since epoch. */
  mtimeMs(path: string): Promise<number>
}

export const IGNORED_DIRS = new Set(['node_modules', '.git', 'out', 'dist', '.venv'])
export const MAX_ENTRIES = 5000

/** Newest file mtime (ms), breadth-first, ignoring heavy folders, looking at <= 5,000 entries. */
export async function lastTouched(folder: string, fs: TouchFs, maxEntries = MAX_ENTRIES): Promise<number | null> {
  let newest: number | null = null
  let seen = 0
  const queue: string[] = [folder]
  while (queue.length && seen < maxEntries) {
    const dir = queue.shift() as string
    let entries: TouchEntry[]
    try {
      entries = await fs.readdir(dir)
    } catch {
      continue
    }
    for (const e of entries) {
      if (seen >= maxEntries) break
      if (e.isDirectory && IGNORED_DIRS.has(e.name)) continue
      seen++
      const full = dir.replace(/[\\/]+$/, '') + '/' + e.name
      if (e.isDirectory) {
        queue.push(full)
        continue
      }
      try {
        const m = await fs.mtimeMs(full)
        if (newest === null || m > newest) newest = m
      } catch {
        /* file vanished */
      }
    }
  }
  return newest
}
