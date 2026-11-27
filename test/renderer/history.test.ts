import { describe, expect, it } from 'vitest'
import { cellMark, diffCounts, toColumns } from '../../src/renderer/history/diffModel'
import { backupIsStale, formatBytes, formatHistoryHash, localInstant, parseHistoryRoute } from '../../src/renderer/history/route'
import { isKnownRoute, parseHash } from '../../src/renderer/lib/routes'

const PATCH = [
  'diff --git a/a.md b/a.md',
  'index 111..222 100644',
  '--- a/a.md',
  '+++ b/a.md',
  '@@ -1,4 +1,5 @@',
  ' keep',
  '-old one',
  '-old two',
  '+new one',
  ' middle',
  '+extra',
  '\\ No newline at end of file',
].join('\n')

describe('toColumns', () => {
  const rows = toColumns(PATCH)
  it('pairs removed lines with the added lines that follow', () => {
    expect(rows[0]).toMatchObject({ left: { kind: 'context', line: 1, text: 'keep' }, right: { kind: 'context', line: 1 } })
    expect(rows[1]).toMatchObject({ left: { kind: 'removed', line: 2, text: 'old one' }, right: { kind: 'added', line: 2, text: 'new one' } })
    expect(rows[2]).toMatchObject({ left: { kind: 'removed', line: 3, text: 'old two' }, right: { kind: 'empty', line: null } })
    expect(rows[3]).toMatchObject({ left: { kind: 'context', line: 4 }, right: { kind: 'context', line: 3 } })
    expect(rows[4]).toMatchObject({ left: { kind: 'empty' }, right: { kind: 'added', line: 4, text: 'extra' } })
    expect(rows).toHaveLength(5)
  })
  it('marks changes with words, not only colour', () => {
    expect(cellMark('removed')).toBe('removed')
    expect(cellMark('added')).toBe('added')
    expect(cellMark('context')).toBe('')
  })
  it('counts and handles empty patches', () => {
    expect(diffCounts(rows)).toEqual({ removed: 2, added: 2 })
    expect(toColumns('')).toEqual([])
  })
})

describe('history route and helpers', () => {
  it('parses and formats the file route', () => {
    expect(parseHistoryRoute('#history')).toEqual({ path: '' })
    expect(parseHistoryRoute('#history/file/goals/my%20file.md')).toEqual({ path: 'goals/my file.md' })
    expect(parseHistoryRoute('#history/file/%E0%A4%A')).toEqual({ path: '' })
    expect(formatHistoryHash('goals/my file.md')).toBe('history/file/goals/my%20file.md')
    expect(parseHistoryRoute(`#${formatHistoryHash('a/b c.md')}`).path).toBe('a/b c.md')
  })
  it('is a known route', () => {
    expect(isKnownRoute('history')).toBe(true)
    expect(parseHash('#history/file/a.md')).toBe('history')
  })
  it('builds an instant from date and time and flags stale backups', () => {
    expect(localInstant('', '10:00')).toBeNull()
    expect(localInstant('2026-11-20', '10:30')).toBe(new Date('2026-11-20T10:30:59').toISOString())
    const now = new Date('2026-11-27T12:00:00Z')
    expect(backupIsStale(null, now)).toBe(true)
    expect(backupIsStale('2026-11-25T12:00:00Z', now)).toBe(false)
    expect(backupIsStale('2026-11-23T12:00:00Z', now)).toBe(true)
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
  })
})
