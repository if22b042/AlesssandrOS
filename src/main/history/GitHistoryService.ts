import * as fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import type { RestorePreview } from '../../shared/history/types'
import type { DataStore } from '../data/DataStore'
import { BACKUP_NAME, MANIFEST, backupId, copyTree, listFiles, readManifest, rotateTarget, scanTarget, toInfo, type BackupManifest } from './backups'
import { createGitRunner } from './git'
import type { BackupInfo, DeletedFile, FileDiff, HistoryEntry, HistoryService, IntegrityReport } from './HistoryService'
import { assertCommitId, isoLocal, normalizeRel } from './paths'

export interface HistoryOptions {
  /** Data folder (already existing). */
  root: string
  device: string
  /** Backup destinations; when empty the default (`<root>/../AlessandrOS-backups`, or `.dev-backups` in development) is used. */
  backupTargets?: string[]
  /** Window between the first pending change and its auto-commit (default 60 s, FR-SYN-12). */
  debounceMs?: number
  now?: () => Date
  /** When given, its change events trigger the auto-commit (same as calling `notifyChange`). */
  store?: Pick<DataStore, 'watch'>
}

export interface GitHistoryService extends HistoryService {
  /** A file changed: schedules the debounced auto-commit. */
  notifyChange(): void
  /** Starts the periodic jobs: daily backup check (hourly), weekly integrity check, hourly flush of unnoticed edits. */
  start(): void
  /** Stops timers and commits pending changes (best effort, at most 3 s). */
  close(): Promise<void>
}

const TRASH = '_trash'
const HOUR = 3_600_000
const AREAS: Record<string, string> = { calendar: 'Orazio', goals: 'Orazio', alessandro: 'Alessandro', settings: 'Settings', carmine: 'Carmine' }

const GITIGNORE = ['*.pdf', 'tito/**/*.jsonl', 'uni/**', '!uni/**/', '!uni/**/*.md', '!uni/study/**/*.json', '*.tmp-*', '.*.tmp-*', ''].join('\n')
const STIGNORE = '.git\n'

interface Change {
  status: string
  path: string
}

function parseNameStatus(raw: string): Change[] {
  const t = raw.split('\0')
  const out: Change[] = []
  for (let i = 0; i + 1 < t.length; i += 2) out.push({ status: t[i]!.charAt(0), path: t[i + 1]! })
  return out.filter((c) => c.path !== '')
}

const ACTION: Record<string, string> = { A: 'added', D: 'removed' }
const hidden = (p: string): boolean => p === TRASH || p.startsWith(`${TRASH}/`) || p === '.git' || p.startsWith('.git/')

export async function createHistoryService(options: HistoryOptions): Promise<GitHistoryService> {
  const root = resolve(options.root)
  const device = options.device
  const now = options.now ?? ((): Date => new Date())
  const debounceMs = options.debounceMs ?? 60_000
  const targets = (options.backupTargets ?? []).length > 0 ? options.backupTargets!.map((t) => resolve(t)) : [defaultBackupTarget(root)]
  const git = createGitRunner(root, () => {
    const d = isoLocal(now())
    return { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d }
  })

  const head = async (): Promise<string> => (await git.out(['rev-parse', 'HEAD'])).trim()

  async function resolveCommit(version: unknown): Promise<string> {
    const id = assertCommitId(version)
    const r = await git.run(['rev-parse', '--verify', '--quiet', `${id}^{commit}`], { allowFail: true })
    if (r.code !== 0) throw new Error(`Unknown version ${id}`)
    return r.stdout.trim()
  }

  /** Moves a working-tree file to `_trash/` (BR-11), never overwriting an existing trash file. */
  async function moveToTrash(rel: string): Promise<void> {
    const from = join(root, rel)
    if (!existsSync(from)) return
    let target = `${TRASH}/${rel}`
    for (let n = 0; existsSync(join(root, target)); n++) {
      const dot = rel.lastIndexOf('.')
      const stem = dot > rel.lastIndexOf('/') ? rel.slice(0, dot) : rel
      const ext = dot > rel.lastIndexOf('/') ? rel.slice(dot) : ''
      target = `${TRASH}/${stem}-${now().getTime()}${n ? `-${n}` : ''}${ext}`
    }
    await fs.mkdir(dirname(join(root, target)), { recursive: true })
    await fs.rename(from, join(root, target))
  }

  async function titleOf(rel: string): Promise<string> {
    try {
      const head4k = (await fs.readFile(join(root, rel), 'utf8')).slice(0, 4096)
      const m = /^title:[ \t]*(.+?)[ \t]*$/m.exec(head4k)
      const title = m?.[1]?.replace(/^(["'])(.*)\1$/, '$2').trim()
      if (title) return title
    } catch {
      // file vanished or unreadable: fall back to its name
    }
    return basename(rel)
  }

  async function messageFor(changes: Change[]): Promise<{ subject: string; body: string }> {
    const list = changes.slice(0, 200).map((c) => `${c.status} ${c.path}`)
    if (changes.length > 200) list.push(`... and ${changes.length - 200} more`)
    const body = list.join('\n')
    if (changes.length === 1) {
      const c = changes[0]!
      const area = AREAS[c.path.split('/')[0] ?? ''] ?? 'Files'
      const name = c.status === 'D' ? basename(c.path) : await titleOf(c.path)
      return { subject: `${area}: ${ACTION[c.status] ?? 'changed'} ${name}`, body }
    }
    return { subject: `${changes.length} changes`, body }
  }

  /** Stages everything and commits. `subject` overrides the generated message. Resolves to the new commit id or null. */
  async function commitAll(subject?: string, allowEmpty = false): Promise<string | null> {
    await git.run(['add', '-A'])
    const changes = parseNameStatus(await git.out(['diff', '--cached', '--name-status', '-z', '--no-renames']))
    if (changes.length === 0 && !allowEmpty) return null
    const msg = await messageFor(changes)
    const args = ['commit', '--no-verify', '--quiet', '--cleanup=verbatim', ...(allowEmpty ? ['--allow-empty'] : []), '-m', subject || msg.subject]
    if (msg.body) args.push('-m', msg.body)
    args.push('-m', `Device: ${device}`)
    await git.run(args)
    return head()
  }

  // ---- init -------------------------------------------------------------------------------------------------------
  try {
    await git.run(['--version'])
  } catch (e) {
    throw new Error(`The system git is required for version history: ${(e as Error).message}`, { cause: e })
  }
  if (!existsSync(join(root, '.git'))) await git.run(['-c', 'init.defaultBranch=main', 'init', '--quiet'])
  if (!existsSync(join(root, '.gitignore'))) await fs.writeFile(join(root, '.gitignore'), GITIGNORE)
  else {
    // Repos made before Umberto study files existed lack the `uni/study` JSON rule (chats): add it, keep the rest.
    const cur = await fs.readFile(join(root, '.gitignore'), 'utf8')
    if (cur.includes('!uni/**/*.md') && !cur.includes('!uni/study/**/*.json')) {
      await fs.writeFile(join(root, '.gitignore'), cur.replace('!uni/**/*.md\n', '!uni/**/*.md\n!uni/study/**/*.json\n'))
    }
  }
  if (!existsSync(join(root, '.stignore'))) await fs.writeFile(join(root, '.stignore'), STIGNORE)
  const hasHead = (await git.run(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowFail: true })).code === 0
  if (!hasHead) await commitAll('Initial history', true)

  // ---- operations -------------------------------------------------------------------------------------------------
  const queued = git.enqueue

  async function restoreCommit(subject: string): Promise<string> {
    const id = await commitAll(subject, true)
    return id ?? head()
  }

  async function listAllBackups(): Promise<{ dir: string; manifest: BackupManifest }[]> {
    const all = (await Promise.all(targets.map((t) => scanTarget(t)))).flat()
    const seen = new Set<string>()
    return all
      .sort((a, b) => Date.parse(b.manifest.time) - Date.parse(a.manifest.time))
      .filter((b) => !seen.has(b.manifest.id) && !!seen.add(b.manifest.id))
  }

  const service: GitHistoryService = {
    commitPending: (reason) => queued(() => commitAll(reason)),

    fileHistory: (path) =>
      queued(async () => {
        const rel = normalizeRel(path)
        const out = await git.out(['log', '--follow', '--format=%x1e%H%x1f%cI%x1f%s%x1f%(trailers:key=Device,valueonly,unfold)', '--', rel])
        return out
          .split('\x1e')
          .filter((l) => l.trim() !== '')
          .map((l): HistoryEntry => {
            const [commit = '', time = '', reason = '', device = ''] = l.split('\x1f')
            const who = device.trim()
            return { commit: commit.trim(), time, reason, ...(who ? { device: who } : {}) }
          })
      }),

    diff: (path, a, b) =>
      queued(async () => {
        const rel = normalizeRel(path)
        const ca = await resolveCommit(a)
        const cb = await resolveCommit(b)
        const patch = await git.out(['diff', '--no-color', '--no-ext-diff', '--no-renames', ca, cb, '--', rel])
        return { path: rel, a: ca, b: cb, patch } satisfies FileDiff
      }),

    restoreFile: (path, version) =>
      queued(async () => {
        const rel = normalizeRel(path)
        const commit = await resolveCommit(version)
        await commitAll('Before restore')
        const existed = (await git.run(['cat-file', '-e', `${commit}:${rel}`], { allowFail: true })).code === 0
        if (existed) await git.run(['checkout', commit, '--', rel])
        else await moveToTrash(rel)
        return restoreCommit(`Restore: ${rel} to ${commit.slice(0, 8)}${existed ? '' : ' (did not exist)'}`)
      }),

    restorePreview: (scopePath, isoTime) =>
      queued(async (): Promise<RestorePreview> => {
        const scope = normalizeRel(scopePath, { allowRoot: true })
        const ms = typeof isoTime === 'string' ? Date.parse(isoTime) : NaN
        if (Number.isNaN(ms)) throw new Error(`Invalid time "${String(isoTime)}"`)
        const before = new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19) + 'Z'
        const target = (await git.out(['rev-list', '-1', `--before=${before}`, 'HEAD'])).trim()
        if (!target) throw new Error(`No version exists at or before ${isoTime}`)
        const scoped = scope === '.' ? [] : ['--', scope]
        // Read-only: compares the working folder (pending edits included) with that version; nothing is staged or written.
        const delta = parseNameStatus(await git.out(['diff', '--name-status', '-z', '--no-renames', target, ...scoped])).filter((c) => !hidden(c.path))
        const comeBack = delta.filter((c) => c.status === 'D').map((c) => c.path)
        const change = delta.filter((c) => c.status !== 'D' && c.status !== 'A').map((c) => c.path)
        const toTrash = new Set(delta.filter((c) => c.status === 'A').map((c) => c.path))
        const untracked = (await git.out(['ls-files', '--others', '--exclude-standard', '-z', ...scoped])).split('\0').filter((p) => p !== '' && !hidden(p))
        for (const p of untracked) {
          const inTarget = (await git.run(['cat-file', '-e', `${target}:${p}`], { allowFail: true })).code === 0
          if (!inTarget) toTrash.add(p)
        }
        const versionTime = (await git.out(['log', '-1', '--format=%cI', target])).trim()
        const sort = (l: Iterable<string>): string[] => [...l].sort((a, b) => a.localeCompare(b))
        return { commit: target, versionTime, comeBack: sort(comeBack), toTrash: sort(toTrash), change: sort(change) }
      }),

    restoreAt: (scopePath, isoTime) =>
      queued(async () => {
        const scope = normalizeRel(scopePath, { allowRoot: true })
        const ms = typeof isoTime === 'string' ? Date.parse(isoTime) : NaN
        if (Number.isNaN(ms)) throw new Error(`Invalid time "${String(isoTime)}"`)
        const before = new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19) + 'Z'
        const find = async (): Promise<string> => (await git.out(['rev-list', '-1', `--before=${before}`, 'HEAD'])).trim()
        if (!(await find())) throw new Error(`No version exists at or before ${isoTime}`)
        await commitAll('Before restore')
        const target = await find()
        const scoped = scope === '.' ? [] : ['--', scope]
        const delta = parseNameStatus(await git.out(['diff', '--name-status', '-z', '--no-renames', 'HEAD', target, ...scoped])).filter((c) => !hidden(c.path))
        const restore = delta.filter((c) => c.status !== 'D').map((c) => c.path)
        if (restore.length > 0) await git.run(['checkout', target, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: restore.join('\0') + '\0' })
        for (const c of delta.filter((d) => d.status === 'D')) await moveToTrash(c.path)
        return restoreCommit(`Restore: ${scope === '.' ? 'everything' : scope} as of ${isoTime}`)
      }),

    deletedFiles: (scopePath) =>
      queued(async (): Promise<DeletedFile[]> => {
        const scope = normalizeRel(scopePath, { allowRoot: true })
        await commitAll() // deletions made outside the app only appear in history once committed
        const present = new Set((await git.out(['ls-tree', '-r', '--name-only', 'HEAD'])).split('\n'))
        const log = await git.out(['log', '--diff-filter=D', '--no-renames', '--name-only', '--format=%x1e%H%x1f%cI', ...(scope === '.' ? [] : ['--', scope])])
        const found = new Map<string, DeletedFile>()
        for (const block of log.split('\x1e').filter((b) => b.trim() !== '')) {
          const [first = '', ...paths] = block.split('\n')
          const [deletedIn = '', time = ''] = first.split('\x1f')
          for (const p of paths.filter((x) => x !== '')) if (!present.has(p) && !found.has(p)) found.set(p, { path: p, deletedIn, time })
        }
        return [...found.values()]
      }),

    backupNow: () =>
      queued(async () => {
        await commitAll()
        const headId = await head()
        const created = now()
        const failures: string[] = []
        let first: BackupInfo | undefined
        for (const target of targets) {
          try {
            await fs.mkdir(target, { recursive: true })
            let when = created
            while (existsSync(join(target, backupId(when)))) when = new Date(when.getTime() + 1000)
            const id = backupId(when)
            const partial = join(target, `${id}.partial`)
            await fs.rm(partial, { recursive: true, force: true })
            try {
              const stats = await copyTree(root, partial)
              const manifest: BackupManifest = { id, time: isoLocal(when), device, fileCount: stats.fileCount, sizeBytes: stats.sizeBytes, head: headId }
              await fs.writeFile(join(partial, MANIFEST), JSON.stringify(manifest, null, 2))
              await fs.rename(partial, join(target, id))
              first ??= toInfo(manifest)
            } catch (e) {
              await fs.rm(partial, { recursive: true, force: true })
              throw e
            }
            await rotateTarget(target)
          } catch (e) {
            failures.push(`${target}: ${(e as Error).message}`)
          }
        }
        if (failures.length > 0) throw new Error(`Backup failed for ${failures.join('; ')}`)
        return first!
      }),

    lastCommit: () =>
      queued(async (): Promise<HistoryEntry | null> => {
        const r = await git.run(['log', '-1', '--format=%H%x1f%cI%x1f%s'], { allowFail: true })
        const [commit = '', time = '', reason = ''] = r.stdout.trim().split('')
        return r.code === 0 && commit !== '' ? { commit, time, reason } : null
      }),

    listBackups: async () => (await listAllBackups()).map((b) => toInfo(b.manifest)),

    restoreBackup: (id) =>
      queued(async () => {
        if (typeof id !== 'string' || !BACKUP_NAME.test(id)) throw new Error(`Invalid backup id "${String(id)}"`)
        const found = (await listAllBackups()).find((b) => b.manifest.id === id)
        if (!found || !(await readManifest(found.dir))) throw new Error(`Backup ${id} not found`)
        await commitAll('Before restore')
        const skip = ['.git', TRASH, MANIFEST]
        const wanted = await listFiles(found.dir, skip)
        const wantedSet = new Set(wanted)
        for (const rel of await listFiles(root, ['.git', TRASH])) if (!wantedSet.has(rel)) await moveToTrash(rel)
        for (const rel of wanted) {
          const src = join(found.dir, rel)
          const dest = join(root, rel)
          const same = await Promise.all([fs.readFile(src), fs.readFile(dest)]).then(([a, b]) => a.equals(b), () => false)
          if (same) continue
          await fs.mkdir(dirname(dest), { recursive: true })
          await fs.copyFile(src, dest)
        }
        return restoreCommit(`Restore backup ${id}`)
      }),

    integrityCheck: () =>
      queued(async (): Promise<IntegrityReport> => {
        const problems: string[] = []
        const fsck = await git.run(['fsck', '--full', '--no-dangling'], { allowFail: true })
        if (fsck.code !== 0) {
          const lines = `${fsck.stderr}\n${fsck.stdout}`.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !/^Checking /.test(l))
          problems.push(...(lines.length > 0 ? lines.map((l) => `git fsck: ${l}`) : [`git fsck failed (exit ${fsck.code})`]))
        }
        try {
          const lock = await fs.stat(join(root, '.git', 'index.lock'))
          if (now().getTime() - lock.mtimeMs > 10 * 60_000) problems.push('A stale .git/index.lock exists (older than 10 minutes); it was not removed automatically.')
        } catch {
          // no lock
        }
        const newest = (await listAllBackups())[0]?.manifest.time
        const reference = newest ?? (await git.out(['log', '--max-parents=0', '--format=%cI'])).trim().split('\n').pop() ?? ''
        const refMs = Date.parse(reference)
        if (!Number.isNaN(refMs) && now().getTime() - refMs > 3 * 24 * HOUR) {
          problems.push(newest ? 'The last backup is older than 3 days.' : 'No backup has been made yet (history is older than 3 days).')
        }
        return { ok: problems.length === 0, problems }
      }),

    notifyChange: () => {
      if (pending || closed) return
      pending = setTimeout(() => {
        pending = undefined
        void queued(() => commitAll()).catch((e: unknown) => console.error('[history] auto-commit failed', e))
      }, debounceMs)
      pending.unref()
    },

    start: () => {
      const log = (what: string) => (e: unknown) => console.error(`[history] ${what} failed`, e)
      const backupIfDue = async (): Promise<void> => {
        const newest = (await listAllBackups())[0]?.manifest.time
        if (!newest || now().getTime() - Date.parse(newest) > 24 * HOUR) await service.backupNow()
      }
      const hourly = setInterval(() => {
        void backupIfDue().catch(log('backup'))
        void queued(() => commitAll()).catch(log('flush'))
      }, HOUR)
      const weekly = setInterval(() => {
        void service.integrityCheck().then((r) => r.ok || console.warn('[history] integrity check:', r.problems), log('integrity check'))
      }, 7 * 24 * HOUR)
      hourly.unref()
      weekly.unref()
      timers.push(hourly, weekly)
      void backupIfDue().catch(log('backup'))
    },

    close: async () => {
      closed = true
      unsubscribe?.()
      if (pending) clearTimeout(pending)
      pending = undefined
      for (const t of timers) clearInterval(t)
      await Promise.race([queued(() => commitAll()).catch(() => null), new Promise((r) => setTimeout(r, 3000).unref())])
    },
  }

  let pending: NodeJS.Timeout | undefined
  let closed = false
  const timers: NodeJS.Timeout[] = []
  const unsubscribe = options.store?.watch(() => service.notifyChange())
  return service
}

function defaultBackupTarget(root: string): string {
  return basename(root) === '.dev-data' ? join(dirname(root), '.dev-backups') : join(dirname(root), 'AlessandrOS-backups')
}
