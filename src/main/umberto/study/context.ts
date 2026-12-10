/** Depth-aware context for one Umberto question: turns brief, digests, notes and chat history into one Claude request. */
import type { AiInputPart, AiRequest } from '../../ai/AiLayer'
import type { PdfNote } from '../types'
import { serializeBrief, type Brief } from './brief'
import type { ChatTurn, Depth } from './chats'
import type { Digest, DigestPage } from './digest-format'
import { ASK_INSTRUCTION } from './prompts'

export const DEEP_CAP_CHARS = 200_000

/** Cuts `text` to `cap` characters (with a marker) so one prompt cannot grow without bound. */
export function capText(text: string, cap: number = DEEP_CAP_CHARS): string {
  if (text.length <= cap) return text
  return `${text.slice(0, Math.max(0, cap))}\n\n[Text cut here: the lecture is longer than fits.]`
}

export interface AskAttachment {
  absPath: string
  /** Safe generated name, e.g. `lecture-p11-20.pdf`. */
  name: string
  from: number
  to: number
}

export interface AskArgs {
  depth: Depth
  brief: Brief | null
  /** Digests by lecture path (relative to `uni/`); for deep, all digests of the course. */
  digests: Map<string, Digest>
  file: string
  page: number
  selection?: string
  notes: PdfNote[]
  history: { summary: string; recent: ChatTurn[] }
  question: string
  /** Page text (pdfjs) used when the current file has no digest. */
  fallbackText?: Map<number, string>
  /** A staged chunk of the current PDF, already resolved by the caller. Used only when the depth/page rule asks for it. */
  attachment?: AskAttachment
}

const baseName = (path: string): string => path.split('/').pop() ?? path

/** Whether this question should come with the PDF itself (the caller stages the chunk only then). */
export function wantsAttachment(depth: Depth, current: Digest | undefined, page: number): boolean {
  if (depth === 'quick') return false
  if (depth === 'deep') return true
  const item = current?.items.find((p) => p.page === page)
  return item !== undefined && (item.formulas.length > 0 || item.figures.length > 0)
}

function renderPage(p: DigestPage): string {
  const lines = [`Page ${p.page}:`, p.text]
  if (p.formulas.length > 0) lines.push('Formulas:', ...p.formulas.map((f) => `$$${f}$$`))
  if (p.figures.length > 0) lines.push('Figures:', ...p.figures.map((f) => `- ${f}`))
  return lines.join('\n')
}

const renderDigest = (file: string, items: DigestPage[]): string => `Lecture ${baseName(file)} (${file}):\n\n${items.map(renderPage).join('\n\n')}`

/** Digest parts of the deep context: furthest lectures (by file order) from the current one drop first until the cap holds. */
function deepParts(digests: Map<string, Digest>, file: string, cap: number = DEEP_CAP_CHARS): string[] {
  const files = [...new Set([...digests.keys(), file])].sort()
  const at = files.indexOf(file)
  const kept = files.filter((f) => digests.has(f)).map((f) => ({ f, text: renderDigest(f, digests.get(f)?.items ?? []), dist: Math.abs(files.indexOf(f) - at) }))
  let total = kept.reduce((n, k) => n + k.text.length, 0)
  while (total > cap) {
    let far = -1
    for (let i = 0; i < kept.length; i++) {
      const k = kept[i]
      if (k && k.f !== file && (far < 0 || k.dist >= (kept[far]?.dist ?? 0))) far = i
    }
    if (far < 0) break
    total -= kept[far]?.text.length ?? 0
    kept.splice(far, 1)
  }
  return kept.map((k) => k.text)
}

function currentParts(args: AskArgs): string[] {
  const { depth, digests, file, page, fallbackText } = args
  const digest = digests.get(file)
  if (depth === 'deep') {
    // Without a digest the page text counts against the same cap; the other lectures' digests get what is left.
    const own = !digest && fallbackText && fallbackText.size > 0 ? capText(fallbackPart(file, fallbackText, undefined)) : undefined
    const parts = deepParts(digests, file, DEEP_CAP_CHARS - (own?.length ?? 0))
    if (own !== undefined) parts.push(own)
    return parts
  }
  const range = depth === 'quick' ? { from: page - 1, to: page + 1 } : undefined
  if (digest) {
    const items = range ? digest.items.filter((p) => p.page >= range.from && p.page <= range.to) : digest.items
    return [renderDigest(file, items)]
  }
  return fallbackText && fallbackText.size > 0 ? [capText(fallbackPart(file, fallbackText, range))] : []
}

function fallbackPart(file: string, text: Map<number, string>, range?: { from: number; to: number }): string {
  const blocks = [...text.entries()]
    .filter(([n]) => !range || (n >= range.from && n <= range.to))
    .sort((a, b) => a[0] - b[0])
    .map(([n, t]) => `Page ${n}:\n${t}`)
  return `Lecture ${baseName(file)} (${file}), no digest yet, plain page text:\n\n${blocks.join('\n\n')}`
}

function renderNotes(notes: PdfNote[]): string {
  return notes
    .map((n) => `Note on page ${n.page}:${n.quote ? `\n> ${n.quote.replaceAll('\n', '\n> ')}` : ''}\n${n.body}`)
    .join('\n\n')
}

function renderHistory(h: AskArgs['history']): string {
  const out: string[] = []
  if (h.summary.trim() !== '') out.push(`Summary of the earlier chat:\n${h.summary.trim()}`)
  for (const t of h.recent) out.push(`${t.role === 'user' ? 'Student' : 'Tutor'}: ${t.text}`)
  return out.join('\n\n')
}

/** Builds the Claude request for one question. Pure: staging the PDF chunk is the caller's job. */
export function buildAskRequest(args: AskArgs): AiRequest {
  const { depth, brief, file, page, selection, notes, history, question, attachment } = args
  const input: AiInputPart[] = [{ source: 'instruction', text: ASK_INSTRUCTION }]
  const material = (text: string): void => void input.push({ source: 'course-material', text })
  const study = (text: string): void => void input.push({ source: 'uni-study', text })

  if (brief) material(`Subject brief:\n${serializeBrief(brief)}`)
  for (const text of currentParts(args)) material(text)
  const attach = attachment !== undefined && wantsAttachment(depth, args.digests.get(file), page)
  if (attach) {
    material(`Attached file ${attachment.name} holds pages ${attachment.from}-${attachment.to} of lecture ${baseName(file)}; its first page is page ${attachment.from}. Cite its pages with those numbers.`)
  }
  study(`The student is reading lecture ${baseName(file)} (${file}), page ${page}. Depth: ${depth}.`)
  if (notes.length > 0) study(`The student's notes on this lecture:\n\n${renderNotes(notes)}`)
  if (selection !== undefined && selection.trim() !== '') study(`Text the student selected on page ${page}:\n${selection}`)
  const chat = renderHistory(history)
  if (chat !== '') study(`Chat so far:\n\n${chat}`)
  study(`Question:\n${question}`)

  return { task: 'umberto-ask', input, ...(attach ? { attachments: [{ absPath: attachment.absPath, name: attachment.name }] } : {}) }
}
