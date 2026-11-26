import type { ParsedStatus } from './types'

type Section = 'goal' | 'todos' | 'open' | 'progress'

const HEADINGS: Record<string, Section> = {
  goal: 'goal',
  'to-dos': 'todos',
  todos: 'todos',
  'to-do': 'todos',
  open: 'open',
  'recent progress': 'progress',
  progress: 'progress',
}

function bulletText(line: string): string | null {
  const t = /^\s*[-*+]\s+(.*)$/.exec(line)?.[1]?.trim()
  return t ? t : null
}

/** Tolerant parser: unknown or missing sections give empty values. */
export function parseStatus(text: string): ParsedStatus {
  const out: ParsedStatus = { goal: '', todos: [], open: [], progress: [] }
  const goalLines: string[] = []
  let section: Section | 'other' | null = null
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd()
    const h = /^#{2,}\s+(.*?)\s*#*$/.exec(line)
    if (h) {
      section = HEADINGS[(h[1] ?? '').toLowerCase()] ?? 'other'
      continue
    }
    if (/^#\s/.test(line)) continue
    const lu = /^last updated:\s*(.+)$/i.exec(line.trim())
    if (lu && !out.lastUpdated) {
      out.lastUpdated = (lu[1] ?? '').trim()
      continue
    }
    if (!line.trim() || section === null || section === 'other') continue
    if (section === 'goal') {
      goalLines.push(line.trim())
    } else if (section === 'todos') {
      const m = /^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(line)
      if (m) {
        const t = (m[2] ?? '').trim()
        if (t) out.todos.push({ text: t, done: m[1] !== ' ' })
      } else {
        const t = bulletText(line)
        if (t) out.todos.push({ text: t, done: false })
      }
    } else {
      const t = bulletText(line)
      if (t) out[section].push(t)
    }
  }
  out.goal = goalLines.join(' ').trim()
  return out
}

/** Pure text transform: adds `- [ ] todo` under `## To-dos`, creating the section when missing. */
export function addTodoToText(text: string, todo: string): string {
  const nl = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.length ? text.replace(/\r\n?/g, '\n').split('\n') : []
  const item = `- [ ] ${todo.trim()}`
  const start = lines.findIndex((l) => /^##\s+(to-?dos?)\s*$/i.test(l.trim()))
  if (start < 0) {
    while (lines.length && lines[lines.length - 1] === '') lines.pop()
    if (lines.length) lines.push('')
    lines.push('## To-dos', item, '')
    return lines.join(nl)
  }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,6}\s/.test(lines[i] ?? '')) {
      end = i
      break
    }
  }
  let insertAt = end
  while (insertAt > start + 1 && (lines[insertAt - 1] ?? '').trim() === '') insertAt--
  lines.splice(insertAt, 0, item)
  return lines.join(nl)
}

export interface StatusIo {
  read(path: string): Promise<string | null>
  /** Must write atomically (temp file + rename). */
  writeAtomic(path: string, text: string): Promise<void>
}

export async function appendTodo(statusPath: string, todo: string, io: StatusIo): Promise<void> {
  if (!todo.trim()) throw new Error('To-do text is empty')
  const text = (await io.read(statusPath)) ?? ''
  await io.writeAtomic(statusPath, addTodoToText(text, todo))
}
