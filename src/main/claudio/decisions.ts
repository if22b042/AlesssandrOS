import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Decision } from './types'
import { DECISIONS_END, DECISIONS_START } from './types'

/**
 * Decision nodes (FR-CLA-08/09, BR-06 exception a): plain-English bullets inside a managed section of the scope's
 * CLAUDE.md. Everything outside the two markers is never touched (byte for byte).
 */

const ID_RE = /^[A-Za-z0-9_-]+$/
const LINE_RE = /^- When (.+) <!-- id:([A-Za-z0-9_-]+)(?: w:(\d+))? -->\s*$/

function clean(s: string): string {
  return s.replace(/<!--|-->/g, '').replace(/\s+/g, ' ').trim()
}

export function formatDecision(d: Pick<Decision, 'id' | 'when' | 'action'>): string {
  const when = clean(d.when).replace(/[,\s]+$/, '')
  const action = clean(d.action).replace(/[.\s]+$/, '')
  const w = when.includes(', ') ? ` w:${when.length}` : ''
  return `- When ${when}, ${action}. <!-- id:${d.id}${w} -->`
}

function parseLine(line: string, scope: string): Decision | undefined {
  const m = LINE_RE.exec(line)
  if (!m) return undefined
  let body = (m[1] as string).trim()
  if (body.endsWith('.')) body = body.slice(0, -1)
  const w = m[3] !== undefined ? Number(m[3]) : -1
  const cut = w > 0 && body.slice(w, w + 2) === ', ' ? w : body.indexOf(', ')
  if (cut <= 0) return undefined
  return { id: m[2] as string, when: body.slice(0, cut), action: body.slice(cut + 2), scope }
}

interface Section {
  /** Index just after the start marker, and index of the end marker. */
  innerStart: number
  innerEnd: number
}

function findSection(text: string): Section | undefined {
  const s = text.indexOf(DECISIONS_START)
  if (s === -1) {
    if (text.includes(DECISIONS_END)) throw new Error('CLAUDE.md has an end marker without a start marker')
    return undefined
  }
  const innerStart = s + DECISIONS_START.length
  const innerEnd = text.indexOf(DECISIONS_END, innerStart)
  if (innerEnd === -1) throw new Error('CLAUDE.md has a start marker without an end marker')
  return { innerStart, innerEnd }
}

export function parseDecisions(text: string, scope: string): Decision[] {
  let sec: Section | undefined
  try {
    sec = findSection(text)
  } catch {
    return []
  }
  if (!sec) return []
  const out: Decision[] = []
  for (const line of text.slice(sec.innerStart, sec.innerEnd).split(/\r?\n/)) {
    const d = parseLine(line, scope)
    if (d) out.push(d)
  }
  return out
}

/** Pure: the new file text with the managed section holding exactly `decisions`. */
export function renderWithDecisions(text: string, decisions: Pick<Decision, 'id' | 'when' | 'action'>[]): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = decisions.map(formatDecision)
  const inner = eol + lines.map((l) => l + eol).join('')
  const sec = findSection(text)
  if (sec) return text.slice(0, sec.innerStart) + inner + text.slice(sec.innerEnd)
  let base = text
  if (base !== '' && !base.endsWith('\n')) base += eol
  if (base !== '') base += eol
  return base + DECISIONS_START + inner + DECISIONS_END + eol
}

export interface DecisionStore {
  claudeHome: string
  /** App userData folder for backups (injected, outside `~/.claude`). */
  backupDir: string
  now?: () => Date
}

export function decisionFile(store: DecisionStore, scope: string): string {
  return scope === 'global' ? join(store.claudeHome, 'CLAUDE.md') : join(scope, 'CLAUDE.md')
}

async function readOrEmpty(path: string): Promise<{ text: string; exists: boolean }> {
  try {
    return { text: await readFile(path, 'utf8'), exists: true }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { text: '', exists: false }
    throw e
  }
}

function stamp(d: Date): string {
  return d.toISOString().replace(/[-:.]/g, '').replace('Z', '')
}

export async function backupFile(path: string, backupDir: string, label: string, now: Date): Promise<string> {
  await mkdir(backupDir, { recursive: true })
  const safe = label.replace(/[^A-Za-z0-9_.-]+/g, '_').slice(0, 60) || 'scope'
  for (let n = 0; ; n++) {
    const dest = join(backupDir, `${safe}-${stamp(now)}${n ? `-${n}` : ''}-${basename(path)}`)
    try {
      await copyFile(path, dest, 1) // COPYFILE_EXCL
      return dest
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n > 50) throw e
    }
  }
}

/** Atomic: temp file in the same folder, then rename over the target. */
export async function atomicWrite(path: string, text: string): Promise<void> {
  const tmp = `${path}.aos-tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    await writeFile(tmp, text, 'utf8')
    await rename(tmp, path)
  } catch (e) {
    await unlink(tmp).catch(() => undefined)
    throw e
  }
}

const queues = new Map<string, Promise<unknown>>()
export function serialized<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const k = key.toLowerCase()
  const run = (queues.get(k) ?? Promise.resolve()).then(fn, fn)
  const tail = run.catch(() => undefined)
  queues.set(k, tail)
  void tail.then(() => {
    if (queues.get(k) === tail) queues.delete(k)
  })
  return run
}

async function mutate(
  store: DecisionStore,
  scope: string,
  change: (list: Decision[]) => Decision[],
): Promise<void> {
  const file = decisionFile(store, scope)
  await serialized(file, async () => {
    const { text, exists } = await readOrEmpty(file)
    const list = change(parseDecisions(text, scope))
    if (list.length === 0 && !text.includes(DECISIONS_START)) return
    const next = renderWithDecisions(text, list)
    if (next === text) return
    if (exists) {
      const label = scope === 'global' ? 'global' : basename(scope)
      await backupFile(file, store.backupDir, label, (store.now ?? (() => new Date()))())
    }
    await atomicWrite(file, next)
  })
}

export async function listDecisions(store: DecisionStore, scope: string): Promise<Decision[]> {
  const { text } = await readOrEmpty(decisionFile(store, scope))
  return parseDecisions(text, scope)
}

/** Creates (no id / unknown id) or updates a decision; returns it. */
export async function saveDecision(
  store: DecisionStore,
  input: { id?: string; when: string; action: string; scope: string },
): Promise<Decision> {
  const when = clean(input.when).replace(/[,\s]+$/, '')
  const action = clean(input.action).replace(/[.\s]+$/, '')
  if (!when || !action) throw new Error('A decision needs a condition and an action')
  const id = input.id ?? `d-${randomBytes(4).toString('hex')}`
  if (!ID_RE.test(id)) throw new Error('Invalid decision id')
  const decision: Decision = { id, when, action, scope: input.scope }
  await mutate(store, input.scope, (list) => {
    const i = list.findIndex((d) => d.id === id)
    if (i === -1) return [...list, decision]
    const copy = list.slice()
    copy[i] = decision
    return copy
  })
  return decision
}

export async function deleteDecision(store: DecisionStore, scope: string, id: string): Promise<void> {
  await mutate(store, scope, (list) => list.filter((d) => d.id !== id))
}
