/**
 * A small, safe Markdown parser for the preview. It produces a tree of plain data; the preview renders it with
 * React elements only, so nothing typed in a note can inject HTML. Pure: no DOM.
 */
export type Inline =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'strong'; children: Inline[] }
  | { t: 'em'; children: Inline[] }
  | { t: 'link'; href: string; children: Inline[] }
  | { t: 'wiki'; name: string; label: string }

export interface ListItem {
  depth: number
  inline: Inline[]
  /** Task list state, null for a plain item. */
  checked: boolean | null
}

export type Block =
  | { t: 'front'; text: string }
  | { t: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; inline: Inline[] }
  | { t: 'para'; inline: Inline[] }
  | { t: 'list'; ordered: boolean; items: ListItem[] }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'rule' }

export const MAX_PREVIEW_CHARS = 200_000

/** Only web, mail and relative targets are kept; `javascript:`, `data:` and the like come back as null. */
export function safeHref(href: string): string | null {
  const h = href.trim()
  if (h === '') return null
  if (/^(https?:|mailto:)/i.test(h)) return h
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(h) || h.startsWith('//')) return null
  return h
}

const INLINE =
  /\[\[([^\][\n]{1,200})\]\]|`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\s][^*\n]*)\*|(?<![A-Za-z0-9])_([^_\s][^_\n]*)_(?![A-Za-z0-9])|\[([^\][\n]*)\]\(([^)\s]*)\)/g

export function parseInline(text: string, depth = 0): Inline[] {
  const out: Inline[] = []
  let last = 0
  const push = (s: string): void => {
    if (s !== '') out.push({ t: 'text', text: s })
  }
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0
    push(text.slice(last, at))
    last = at + m[0].length
    const kids = (s: string): Inline[] => (depth >= 3 ? [{ t: 'text', text: s }] : parseInline(s, depth + 1))
    if (m[1] !== undefined) {
      const bar = m[1].indexOf('|')
      const target = (bar === -1 ? m[1] : m[1].slice(0, bar)).trim()
      const name = target.split('#')[0]?.trim() ?? ''
      const alias = bar === -1 ? '' : m[1].slice(bar + 1).trim()
      if (name === '') push(m[0])
      else out.push({ t: 'wiki', name, label: alias || target })
    } else if (m[2] !== undefined) out.push({ t: 'code', text: m[2] })
    else if (m[3] !== undefined || m[4] !== undefined) out.push({ t: 'strong', children: kids(m[3] ?? m[4] ?? '') })
    else if (m[5] !== undefined || m[6] !== undefined) out.push({ t: 'em', children: kids(m[5] ?? m[6] ?? '') })
    else {
      const href = safeHref(m[8] ?? '')
      if (href === null) push(m[0])
      else out.push({ t: 'link', href, children: kids(m[7] ?? '') })
    }
  }
  push(text.slice(last))
  return out
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const RULE = /^(-{3,}|\*{3,}|_{3,})\s*$/
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
const FENCE = /^\s*(```|~~~)\s*([\w+-]*)\s*$/

const startsBlock = (line: string): boolean => HEADING.test(line) || RULE.test(line) || ITEM.test(line) || FENCE.test(line) || /^\s*>/.test(line)

export function parseMarkdown(source: string, depth = 0): Block[] {
  const text = source.length > MAX_PREVIEW_CHARS ? source.slice(0, MAX_PREVIEW_CHARS) : source
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0
  if (depth === 0 && lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, n) => n > 0 && l.trim() === '---')
    if (end > 0) {
      blocks.push({ t: 'front', text: lines.slice(1, end).join('\n') })
      i = end + 1
    }
  }
  while (i < lines.length) {
    const line = lines[i] ?? ''
    if (line.trim() === '') {
      i++
      continue
    }
    const fence = FENCE.exec(line)
    if (fence) {
      const body: string[] = []
      i++
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith(fence[1] ?? '```')) body.push(lines[i++] ?? '')
      i++
      blocks.push({ t: 'code', lang: fence[2] ?? '', text: body.join('\n') })
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      blocks.push({ t: 'heading', level: (heading[1]?.length ?? 1) as 1, inline: parseInline(heading[2] ?? '') })
      i++
      continue
    }
    if (RULE.test(line)) {
      blocks.push({ t: 'rule' })
      i++
      continue
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i] ?? '')) body.push((lines[i++] ?? '').replace(/^\s*> ?/, ''))
      blocks.push({ t: 'quote', blocks: depth >= 4 ? [{ t: 'para', inline: [{ t: 'text', text: body.join(' ') }] }] : parseMarkdown(body.join('\n'), depth + 1) })
      continue
    }
    const first = ITEM.exec(line)
    if (first) {
      const items: ListItem[] = []
      const ordered = /\d/.test(first[2] ?? '')
      while (i < lines.length) {
        const m = ITEM.exec(lines[i] ?? '')
        if (!m) break
        let body = m[3] ?? ''
        let checked: boolean | null = null
        const task = /^\[([ xX])\]\s+(.*)$/.exec(body)
        if (task) {
          checked = task[1] !== ' '
          body = task[2] ?? ''
        }
        items.push({ depth: Math.min(4, Math.floor((m[1] ?? '').replaceAll('\t', '  ').length / 2)), inline: parseInline(body), checked })
        i++
      }
      blocks.push({ t: 'list', ordered, items })
      continue
    }
    const para: string[] = []
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && (para.length === 0 || !startsBlock(lines[i] ?? ''))) para.push((lines[i++] ?? '').trim())
    blocks.push({ t: 'para', inline: parseInline(para.join(' ')) })
  }
  return blocks
}
