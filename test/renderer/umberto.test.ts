import { describe, expect, it } from 'vitest'
import { bytesToBase64, clampPage, formatSize, isCollectionName, lastSyncText, matchPages, normalizeMoodleUrl, pickSemester, signInErrorText, stepZoom, windowTitle } from '../../src/renderer/umberto/model'

describe('umberto model', () => {
  it('window title carries the pdf name for Tito', () => {
    expect(windowTitle('slides.pdf')).toBe('AlessandrOS — slides.pdf')
    expect(windowTitle(null)).toBe('AlessandrOS')
  })
  it('sign-in errors are calm', () => {
    expect(signInErrorText(new Error('Moodle sign-in failed: check username and password'))).toBe('Wrong username or password')
    expect(signInErrorText(new Error('fetch failed'))).toBe('Moodle not reachable')
  })
  it('accepts only https moodle addresses', () => {
    expect(normalizeMoodleUrl('moodle.technikum-wien.at/')).toBe('https://moodle.technikum-wien.at')
    expect(normalizeMoodleUrl('http://x.at')).toBeNull()
    expect(normalizeMoodleUrl('https://u:p@x.at')).toBeNull()
    expect(normalizeMoodleUrl('')).toBeNull()
  })
  it('pages, zoom and search', () => {
    expect(clampPage(0, 10)).toBe(1)
    expect(clampPage(99, 10)).toBe(10)
    expect(clampPage(NaN, 10)).toBe(1)
    expect(stepZoom(1, 1)).toBe(1.25)
    expect(stepZoom(0.5, -1)).toBe(0.5)
    expect(stepZoom(4, 1)).toBe(4)
    expect(matchPages(['Big O', 'nothing', 'big big'], ' big ')).toEqual([
      { page: 1, count: 1 },
      { page: 3, count: 2 },
    ])
    expect(matchPages(['a'], '')).toEqual([])
  })
  it('formats sizes, sync time, names and base64', () => {
    expect(formatSize(512)).toBe('512 B')
    expect(formatSize(2048)).toBe('2 KB')
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(lastSyncText(null, new Date())).toBe('Not synced yet')
    expect(lastSyncText('2026-11-26T09:15:00Z', new Date('2026-11-26T12:00:00Z'))).toBe('Last sync 10:15')
    expect(isCollectionName('Exam prep')).toBe(true)
    expect(isCollectionName('..')).toBe(false)
    expect(isCollectionName('a/b')).toBe(false)
    expect(bytesToBase64(new Uint8Array(100000).fill(65)).length).toBe(Math.ceil(100000 / 3) * 4)
    expect(pickSemester(['WS2026', 'SS2026'], null)).toBe('WS2026')
    expect(pickSemester(['WS2026'], 'collections')).toBe('collections')
  })
})
