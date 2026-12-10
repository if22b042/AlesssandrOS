import { parseFile, serializeFile } from '../../data/frontmatter'

export interface DigestPage {
  page: number
  text: string
  formulas: string[]
  figures: string[]
  topics: string[]
}

export interface Digest {
  source: string
  hash: string
  pages: number
  mode: 'visual' | 'text'
  made: string
  items: DigestPage[]
}

const PAGE_HEADING = /^## Page (\d+)\s*$/
const SECTION_HEADING = /^### (Formulas|Figures|Topics)\s*$/

/** Keeps one item on one line; a newline inside a formula, figure or topic would break the format. */
const oneLine = (s: string): string => s.replace(/\s*\r?\n\s*/g, ' ').trim()

function serializePage(p: DigestPage): string {
  const lines = [`## Page ${p.page}`, '']
  const text = p.text.trim()
  if (text !== '') lines.push(text, '')
  lines.push('### Formulas', '', ...p.formulas.map((f) => `$$${oneLine(f)}$$`), '')
  lines.push('### Figures', '', ...p.figures.map((f) => `- ${oneLine(f)}`), '')
  lines.push('### Topics', '', p.topics.map(oneLine).join(', '), '')
  return lines.join('\n')
}

/** Digest file: YAML frontmatter (source, hash, pages, mode, made), then one section per page. */
export function serializeDigest(d: Digest): string {
  const body = d.items.map(serializePage).join('\n')
  return serializeFile({ source: d.source, hash: d.hash, pages: d.pages, mode: d.mode, made: d.made }, body)
}

/** Parses the per-page sections of a body (no frontmatter). Unknown lines outside sections are ignored. */
function parsePages(body: string): DigestPage[] {
  const blocks: { page: number; lines: string[] }[] = []
  for (const line of body.replace(/\r\n?/g, '\n').split('\n')) {
    const m = PAGE_HEADING.exec(line)
    if (m) blocks.push({ page: Number(m[1]), lines: [] })
    else blocks.at(-1)?.lines.push(line)
  }
  return blocks.map((b) => toPage(b.page, b.lines))
}

function toPage(page: number, lines: string[]): DigestPage {
  const out: DigestPage = { page, text: '', formulas: [], figures: [], topics: [] }
  const text: string[] = []
  const topics: string[] = []
  let section: 'text' | 'Formulas' | 'Figures' | 'Topics' = 'text'
  for (const raw of lines) {
    const heading = SECTION_HEADING.exec(raw)
    if (heading) {
      section = heading[1] as typeof section
      continue
    }
    const line = raw.trim()
    if (section === 'text') text.push(raw)
    else if (line === '') continue
    else if (section === 'Formulas') {
      if (line.length >= 4 && line.startsWith('$$') && line.endsWith('$$')) out.formulas.push(line.slice(2, -2).trim())
    } else if (section === 'Figures') {
      if (line.startsWith('- ')) out.figures.push(line.slice(2).trim())
    } else topics.push(line)
  }
  out.text = text.join('\n').trim()
  out.topics = topics
    .join(',')
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t !== '')
  return out
}

/** Parses a digest file. Returns null if the frontmatter is missing or its keys are invalid. */
export function parseDigest(md: string): Digest | null {
  let file: ReturnType<typeof parseFile>
  try {
    file = parseFile(md)
  } catch {
    return null
  }
  const { source, hash, pages, mode, made } = file.data
  if (typeof source !== 'string' || typeof hash !== 'string' || typeof made !== 'string') return null
  if (typeof pages !== 'number' || !Number.isInteger(pages)) return null
  if (mode !== 'visual' && mode !== 'text') return null
  return { source, hash, pages, mode, made, items: parsePages(file.body) }
}

/** Parses Claude's answer for one chunk: keeps pages `from..to` (inclusive), first occurrence wins. */
export function parseChunkAnswer(md: string, from: number, to: number): DigestPage[] {
  const seen = new Set<number>()
  const out: DigestPage[] = []
  for (const p of parsePages(md)) {
    if (p.page < from || p.page > to || seen.has(p.page)) continue
    seen.add(p.page)
    out.push(p)
  }
  return out
}
