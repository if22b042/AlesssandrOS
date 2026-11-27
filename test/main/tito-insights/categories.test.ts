import { describe, expect, it } from 'vitest'
import { classify, projectOf, siteOf } from '../../../src/main/tito-insights/categories'

const none = { mappings: { processes: {}, sites: {} } }

describe('classify', () => {
  it('categorises apps by process, ignoring case and .exe', () => {
    expect(classify('Code.exe', 'a.ts', none)).toMatchObject({ app: 'code', category: 'Development' })
    expect(classify('AcroRd32', 'x.pdf', none).category).toBe('Study')
    expect(classify('unknownapp', 'x', none).category).toBe('Other')
  })

  it('recognises sites in a browser title', () => {
    expect(classify('chrome', 'Funny cats - YouTube - Google Chrome', none)).toEqual({ app: 'chrome', site: 'youtube', category: 'Video' })
    expect(classify('msedge', 'Inbox - mail.example.com', none)).toMatchObject({ site: 'mail.example.com', category: 'Browsing' })
    expect(classify('firefox', 'Some page', none)).toEqual({ app: 'firefox', category: 'Browsing' })
  })

  it('does not read sites out of non-browser titles', () => {
    expect(classify('notepad', 'youtube notes', none)).toEqual({ app: 'notepad', category: 'Other' })
  })

  it('lets the user mapping win: site first, then app', () => {
    const ctx = { mappings: { processes: { chrome: 'Study' }, sites: { youtube: 'Study' } } }
    expect(classify('chrome', 'Lecture - YouTube', ctx).category).toBe('Study')
    expect(classify('chrome', 'Cats - Reddit', ctx).category).toBe('Study')
    expect(classify('chrome', 'Cats - Reddit', none).category).toBe('Social')
  })

  it('marks manual game exes as games', () => {
    expect(classify('FakeGame.exe', 'Fake Game', { ...none, gameProcesses: new Set(['fakegame']) }).category).toBe('Games')
  })

  it('never exposes an excluded title', () => {
    expect(classify('keepass', 'excluded', none)).toEqual({ app: 'Hidden', category: 'Other' })
  })
})

describe('siteOf', () => {
  it('prefers known sites and falls back to a domain', () => {
    expect(siteOf('Home / X.com')).toMatchObject({ site: 'x.com', category: 'Social' })
    expect(siteOf('Docs - docs.example.org')).toEqual({ site: 'docs.example.org' })
    expect(siteOf('nothing here')).toBeUndefined()
  })
})

describe('projectOf', () => {
  const projects = [
    { name: 'Alpha Tool', folder: 'C:\\work\\alpha-tool', url: 'http://localhost:5173' },
    { name: 'Alpha', folder: 'C:\\work\\alpha' },
    { name: 'Zed', folder: '/home/u/zed-notes' },
  ]
  it('matches a folder name token in the title, longest match wins', () => {
    expect(projectOf('main.ts - alpha-tool - Visual Studio Code', projects)).toBe('Alpha Tool')
    expect(projectOf('main.ts - alpha - Visual Studio Code', projects)).toBe('Alpha')
  })
  it('matches the project URL host', () => {
    expect(projectOf('Preview - localhost:5173', projects)).toBe('Alpha Tool')
  })
  it('does not match inside a longer word', () => {
    expect(projectOf('alphabet soup', projects)).toBeUndefined()
  })
  it('ignores excluded and empty titles', () => {
    expect(projectOf('excluded', projects)).toBeUndefined()
    expect(projectOf('', projects)).toBeUndefined()
  })
})
