import { describe, expect, it } from 'vitest'
import type { Block } from '../../src/shared/types'
import { countdown, expandRecurrence, isoWeek, overlapsConstraint } from '../../src/shared/time'

describe('time stubs (B5a)', () => {
  it('throw until implemented', () => {
    expect(() => expandRecurrence({} as Block, '', '')).toThrow('not implemented: B5a')
    expect(() => isoWeek('2026-11-26')).toThrow('not implemented: B5a')
    expect(() => overlapsConstraint('', '', [])).toThrow('not implemented: B5a')
    expect(() => countdown('', '')).toThrow('not implemented: B5a')
  })
})
