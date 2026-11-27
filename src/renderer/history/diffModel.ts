/** Unified diff -> two columns (old left, new right). Pure: no DOM. */
export type CellKind = 'context' | 'removed' | 'added' | 'empty'

export interface DiffCell {
  kind: CellKind
  /** Line number in that version, or null for an empty cell. */
  line: number | null
  text: string
}

export interface DiffRow {
  left: DiffCell
  right: DiffCell
}

/** Spoken/visible mark for a cell (the colour is never the only signal). */
export function cellMark(kind: CellKind): string {
  return kind === 'removed' ? 'removed' : kind === 'added' ? 'added' : ''
}

const EMPTY: DiffCell = { kind: 'empty', line: null, text: '' }

/** Rows of a unified diff; a block of removed lines is paired with the added lines that follow it. Hunks are separated by no row. */
export function toColumns(patch: string): DiffRow[] {
  const rows: DiffRow[] = []
  let oldNo = 0
  let newNo = 0
  let inHunk = false
  let removed: DiffCell[] = []
  let added: DiffCell[] = []

  const flush = (): void => {
    const n = Math.max(removed.length, added.length)
    for (let i = 0; i < n; i++) rows.push({ left: removed[i] ?? EMPTY, right: added[i] ?? EMPTY })
    removed = []
    added = []
  }

  for (const raw of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
    if (header) {
      flush()
      oldNo = Number(header[1])
      newNo = Number(header[2])
      inHunk = true
      continue
    }
    if (!inHunk) continue
    const line = raw.replace(/\r$/, '')
    const sign = line.charAt(0)
    const text = line.slice(1)
    if (sign === '-') removed.push({ kind: 'removed', line: oldNo++, text })
    else if (sign === '+') added.push({ kind: 'added', line: newNo++, text })
    else if (sign === ' ') {
      flush()
      rows.push({ left: { kind: 'context', line: oldNo++, text }, right: { kind: 'context', line: newNo++, text } })
    }
    // "\ No newline at end of file" and trailing blanks are ignored
  }
  flush()
  return rows
}

/** Counts for a one-line summary. */
export function diffCounts(rows: readonly DiffRow[]): { removed: number; added: number } {
  return { removed: rows.filter((r) => r.left.kind === 'removed').length, added: rows.filter((r) => r.right.kind === 'added').length }
}
