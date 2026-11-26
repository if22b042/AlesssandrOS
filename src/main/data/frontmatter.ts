import { parse, stringify } from 'yaml'

export interface ParsedFile {
  data: Record<string, unknown>
  body: string
}

/** Splits `---\n<yaml>\n---\n<body>` (CRLF or LF, optional BOM). Throws if the frontmatter is missing or not a map. */
export function parseFile(raw: string): ParsedFile {
  const text = (raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw).replace(/\r\n?/g, '\n')
  if (!text.startsWith('---\n')) throw new Error('missing frontmatter')
  for (let from = 3; ; ) {
    const i = text.indexOf('\n---', from)
    if (i < 0) throw new Error('unterminated frontmatter')
    const after = text.slice(i + 4).match(/^[ \t]*(\n|$)/)
    if (after) return { data: yamlMap(text.slice(4, i + 1)), body: text.slice(i + 4 + after[0].length) }
    from = i + 4
  }
}

function yamlMap(source: string): Record<string, unknown> {
  let value: unknown
  try {
    value = parse(source)
  } catch (e) {
    throw new Error(`invalid YAML: ${e instanceof Error ? (e.message.split('\n')[0] ?? '') : String(e)}`, { cause: e })
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('frontmatter is not a map')
  return value as Record<string, unknown>
}

/** Key order: id, type, title first, then the rest as given. */
export function orderKeys(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of ['id', 'type', 'title']) if (data[k] !== undefined) out[k] = data[k]
  for (const [k, v] of Object.entries(data)) if (v !== undefined && !(k in out)) out[k] = v
  return out
}

/** LF-only, no BOM. */
export function serializeFile(data: Record<string, unknown>, body: string): string {
  const yaml = stringify(orderKeys(data), { lineWidth: 0 })
  return `---\n${yaml}---\n${body.replace(/\r\n?/g, '\n')}`
}
