import type { PdfNote } from './types'

/**
 * Notes of one PDF as one Markdown file (readable in Filippo / Obsidian):
 *
 *   ---
 *   pdf: "WS2026/algorithms/slides.pdf"
 *   ---
 *   # slides
 *
 *   ## p. 3
 *   <!-- id: n8f2k1 -->
 *   > quoted text
 *
 *   The note, Markdown.
 *
 * A body line that would read as a page heading, and a body that starts with `>`, get one extra backslash.
 */

const HEADING = /^## p\. (\d+)\s*$/
const ID_LINE = /^<!-- id: ([A-Za-z0-9_-]+) -->\s*$/
const ANY_HEADING = /^\\*## p\. \d+\s*$/
const ESCAPED_HEADING = /^\\+## p\. \d+\s*$/

function escapeBody(body: string): string {
  const lines = body.split('\n').map((l) => (ANY_HEADING.test(l) ? `\\${l}` : l))
  if (lines[0] !== undefined && /^\\*>/.test(lines[0])) lines[0] = `\\${lines[0]}`
  return lines.join('\n')
}

function unescapeBody(body: string): string {
  const lines = body.split('\n').map((l) => (ESCAPED_HEADING.test(l) ? l.slice(1) : l))
  if (lines[0] !== undefined && /^\\+>/.test(lines[0])) lines[0] = lines[0].slice(1)
  return lines.join('\n')
}

const norm = (s: string): string => s.replaceAll('\r\n', '\n').replaceAll('\r', '\n')

export function newNoteId(random: () => number = Math.random, now: () => number = Date.now): string {
  return `n${Math.floor(random() * 36 ** 5)
    .toString(36)
    .padStart(5, '0')}${now().toString(36).slice(-4)}`
}

export function serializeNotes(pdfPath: string, notes: readonly PdfNote[]): string {
  const name = (pdfPath.split('/').pop() ?? pdfPath).replace(/\.[^.]+$/, '')
  const sorted = notes.map((n, i) => ({ n, i })).sort((a, b) => a.n.page - b.n.page || a.i - b.i)
  const out: string[] = ['---', `pdf: ${JSON.stringify(pdfPath)}`, '---', `# ${name.replaceAll('\n', ' ')}`, '']
  for (const { n } of sorted) {
    out.push(`## p. ${n.page}`, `<!-- id: ${n.id} -->`)
    const quote = n.quote === undefined ? '' : norm(n.quote).trim()
    if (quote !== '') for (const l of quote.split('\n')) out.push(l === '' ? '>' : `> ${l}`)
    out.push('')
    const body = norm(n.body).trim()
    if (body !== '') out.push(escapeBody(body), '')
  }
  return out.join('\n').replace(/\n+$/, '\n')
}

type Phase = 'head' | 'quote' | 'body'

export function parseNotes(text: string): PdfNote[] {
  const lines = norm(text).split('\n')
  let i = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.indexOf('---', 1)
    if (end > 0) i = end + 1
  }
  const notes: PdfNote[] = []
  let cur: { page: number; id?: string; quote: string[]; body: string[]; phase: Phase } | undefined
  const flush = (): void => {
    if (!cur) return
    const quote = cur.quote.join('\n').trim()
    notes.push({
      id: cur.id ?? `n-${notes.length + 1}`,
      page: cur.page,
      ...(quote !== '' ? { quote } : {}),
      body: unescapeBody(cur.body.join('\n').trim()),
    })
    cur = undefined
  }
  for (; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const h = HEADING.exec(line)
    if (h) {
      flush()
      cur = { page: Number(h[1]), quote: [], body: [], phase: 'head' }
      continue
    }
    if (!cur) continue
    if (cur.phase === 'head') {
      const id = ID_LINE.exec(line)
      if (id) {
        cur.id = id[1]
        continue
      }
      cur.phase = 'quote'
    }
    if (cur.phase === 'quote') {
      if (line.startsWith('>')) {
        cur.quote.push(line.replace(/^> ?/, ''))
        continue
      }
      cur.phase = 'body'
      if (line.trim() === '') continue
    }
    cur.body.push(line)
  }
  flush()
  return notes
}
