import { describe, expect, it } from 'vitest'
import { clock } from '../../../src/renderer/umberto/practice/practiceModel'

describe('clock', () => {
  it('formats minutes and hours and never goes below zero', () => {
    expect(clock(75)).toBe('1:15')
    expect(clock(3900)).toBe('1:05:00')
    expect(clock(-3)).toBe('0:00')
  })
})
