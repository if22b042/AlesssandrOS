import { describe, expect, it } from 'vitest'
import { closesAfter, cycleIndex, enterIntent, isUndoKey } from '../../src/renderer/command/model'
import { queryFromHash, searchEntities } from '../../src/renderer/command/searchModel'
import { parseHash } from '../../src/renderer/lib/routes'
import type { AnyEntity, EntityFile } from '../../src/shared/types'

const base = { hasText: true, current: true, needsConfirm: false, unknown: false, confirming: false, busy: false }

describe('enterIntent', () => {
  it('runs a sure action at once', () => expect(enterIntent(base)).toBe('execute'))
  it('asks once for a doubtful action, then runs', () => {
    expect(enterIntent({ ...base, needsConfirm: true })).toBe('confirm')
    expect(enterIntent({ ...base, needsConfirm: true, confirming: true })).toBe('execute')
  })
  it('waits while the reading is of older text, does nothing when empty, busy or unknown', () => {
    expect(enterIntent({ ...base, current: false })).toBe('wait')
    expect(enterIntent({ ...base, hasText: false })).toBe('none')
    expect(enterIntent({ ...base, busy: true })).toBe('none')
    expect(enterIntent({ ...base, unknown: true })).toBe('none')
  })
})

describe('keys', () => {
  it('Tab wraps around the readings', () => {
    expect(cycleIndex(0, 3)).toBe(1)
    expect(cycleIndex(2, 3)).toBe(0)
    expect(cycleIndex(0, 1)).toBe(0)
  })
  it('Ctrl+Z undoes only on an empty line', () => {
    const z = { key: 'z', ctrlKey: true, shiftKey: false, altKey: false }
    expect(isUndoKey(z, true)).toBe(true)
    expect(isUndoKey(z, false)).toBe(false)
    expect(isUndoKey({ ...z, shiftKey: true }, true)).toBe(false)
  })
  it('opening and searching close the bar', () => {
    expect(closesAfter('open')).toBe(true)
    expect(closesAfter('search')).toBe(true)
    expect(closesAfter('add-thought')).toBe(false)
  })
})

function file(frontmatter: Record<string, unknown>, body = ''): EntityFile<AnyEntity> {
  return { frontmatter, body, path: 'x.md' } as unknown as EntityFile<AnyEntity>
}

describe('search', () => {
  const files = [
    file({ id: 'B1', type: 'block', title: 'Run 6 km', start: '2026-11-27T07:00:00+01:00' }),
    file({ id: 'B2', type: 'block', title: 'Dentist', start: '2026-11-28T09:00:00+01:00' }, 'ask about the 6 km plan'),
    file({ id: 'T1', type: 'thought', date: '2026-11-25', thoughts: ['Focus is better after a Spaziergang', 'x'] }),
    file({ id: 'M1', type: 'milestone', title: 'Abgabe Statistik', date: '2026-12-15' }),
  ]
  it('matches every word, title hits first', () => {
    expect(searchEntities(files, '6 km').map((h) => h.id)).toEqual(['B1', 'B2'])
  })
  it('ignores case and accents, and finds thoughts', () => {
    const hits = searchEntities(files, 'SPAZIERGANG')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ type: 'Thought', route: 'alessandro' })
  })
  it('returns nothing for an empty query or no match', () => {
    expect(searchEntities(files, '  ')).toEqual([])
    expect(searchEntities(files, 'zebra')).toEqual([])
  })
  it('reads the query from the hash', () => {
    expect(queryFromHash('#search?q=run%20km')).toBe('run km')
    expect(queryFromHash('#search')).toBe('')
  })
  it('the search route is known', () => expect(parseHash('#search?q=a')).toBe('search'))
})
