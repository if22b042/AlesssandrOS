import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  closeContextMenu,
  currentContextMenu,
  openContextMenu,
  separator,
  subscribeContextMenu,
} from '../../src/renderer/ui/contextMenu'
import {
  ASK_INSTRUCTION,
  SNAPSHOT_MAX_CHARS,
  askFailureText,
  buildAskInput,
  buildGenericItems,
  buildSnapshot,
  firstEnabled,
  lastEnabled,
  pickTitle,
  placeMenu,
  placeSubmenu,
  shortText,
  snapshotToText,
  stepEnabled,
  tidySeparators,
  typeahead,
  type GenericActions,
  type TargetInfo,
} from '../../src/renderer/ui/contextMenuModel'

class FakeElement {
  constructor(private rect = { left: 40, bottom: 90 }) {}
  getBoundingClientRect() {
    return this.rect
  }
}

beforeAll(() => {
  vi.stubGlobal('Element', FakeElement)
})
afterEach(() => closeContextMenu())

const ev = (over: Partial<Parameters<typeof openContextMenu>[0]> = {}) => ({
  clientX: 10,
  clientY: 20,
  target: null,
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
  ...over,
})
const item = (id: string) => ({ id, label: id, onSelect: () => undefined })

describe('context menu store', () => {
  it('opens at the pointer, stops the event, notifies subscribers and closes', () => {
    const seen: (string | undefined)[] = []
    const off = subscribeContextMenu(() => seen.push(currentContextMenu()?.title))
    const e = ev()
    openContextMenu(e, { title: 'Run', items: [item('a')] })
    expect(e.preventDefault).toHaveBeenCalled()
    expect(e.stopPropagation).toHaveBeenCalled()
    expect(currentContextMenu()).toMatchObject({ x: 10, y: 20, title: 'Run', anchor: null })
    closeContextMenu()
    closeContextMenu() // a second close is silent
    expect(currentContextMenu()).toBeNull()
    expect(seen).toEqual(['Run', undefined])
    off()
    openContextMenu(ev(), { items: [] })
    expect(seen).toHaveLength(2)
  })

  it('a keyboard event (0,0) opens at the anchor bottom-left', () => {
    const anchor = new FakeElement({ left: 40, bottom: 90 })
    openContextMenu(ev({ clientX: 0, clientY: 0, target: anchor as unknown as EventTarget }), { items: [] })
    expect(currentContextMenu()).toMatchObject({ x: 40, y: 90 })
    expect(currentContextMenu()?.anchor).toBe(anchor)
  })
})

describe('placement', () => {
  it('stays put when it fits', () => expect(placeMenu(100, 100, 200, 150, 1000, 800)).toEqual({ left: 100, top: 100 }))
  it('flips left and up at the right and bottom edges', () => {
    expect(placeMenu(900, 100, 200, 150, 1000, 800)).toEqual({ left: 700, top: 100 })
    expect(placeMenu(100, 750, 200, 150, 1000, 800)).toEqual({ left: 100, top: 600 })
  })
  it('clamps inside the 8 px margin when neither side fits', () => {
    expect(placeMenu(5, 5, 200, 150, 1000, 800)).toEqual({ left: 8, top: 8 })
    expect(placeMenu(50, 50, 400, 300, 300, 200)).toEqual({ left: 8, top: 8 })
  })
  it('submenus open to the right of the row, to the left at the edge', () => {
    expect(placeSubmenu({ left: 100, right: 300, top: 50 }, 200, 100, 1000, 800)).toEqual({ left: 300, top: 50 })
    expect(placeSubmenu({ left: 700, right: 900, top: 50 }, 200, 100, 1000, 800)).toEqual({ left: 500, top: 50 })
    expect(placeSubmenu({ left: 100, right: 300, top: 780 }, 200, 100, 1000, 800).top).toBe(692)
  })
})

describe('keyboard helpers', () => {
  const dis = [false, true, false, false]
  it('arrows wrap and skip disabled rows', () => {
    expect(stepEnabled(dis, 0, 1)).toBe(2)
    expect(stepEnabled(dis, 3, 1)).toBe(0)
    expect(stepEnabled(dis, 0, -1)).toBe(3)
    expect(stepEnabled([true, true], 0, 1)).toBe(-1)
    expect(stepEnabled(dis, -1, 1)).toBe(0)
  })
  it('Home and End', () => {
    expect(firstEnabled([true, false, false])).toBe(1)
    expect(lastEnabled([false, false, true])).toBe(1)
  })
  it('typing a letter jumps to the next row that starts with it', () => {
    const labels = ['Copy', 'Cut', 'Paste', 'Copy link']
    const none = [false, false, false, false]
    expect(typeahead(labels, none, 0, 'c')).toBe(1)
    expect(typeahead(labels, none, 3, 'C')).toBe(0)
    expect(typeahead(labels, [false, true, false, false], 0, 'c')).toBe(3)
    expect(typeahead(labels, none, 0, 'z')).toBe(-1)
  })
  it('tidySeparators drops leading, trailing and doubled rules', () => {
    const a = item('a')
    const b = item('b')
    expect(tidySeparators([separator, a, separator, separator, b, separator])).toEqual([a, separator, b])
    expect(tidySeparators([separator])).toEqual([])
  })
})

describe('titles and text', () => {
  it('shortText collapses whitespace and cuts with an ellipsis', () => {
    expect(shortText('  a \n  b ', 10)).toBe('a b')
    expect(shortText('x'.repeat(100), 60)).toHaveLength(60)
    expect(shortText('x'.repeat(100), 60).endsWith('…')).toBe(true)
  })
  it('pickTitle takes the first candidate with text', () => {
    expect(pickTitle([null, '  ', 'Run 8 km', 'x'])).toBe('Run 8 km')
    expect(pickTitle([undefined, ''])).toBeUndefined()
  })
})

describe('generic menu items', () => {
  const base: TargetInfo = { selection: '', editable: false, editableHasSelection: false, linkHref: null, isHome: false }
  const calls: string[] = []
  const a: GenericActions = {
    copyText: (t) => calls.push(`copy:${t}`),
    searchFor: (q) => calls.push(`search:${q}`),
    edit: (x) => calls.push(`edit:${x}`),
    openLink: (h) => calls.push(`open:${h}`),
    goHome: () => calls.push('home'),
  }
  const build = (t: Partial<TargetInfo>) => buildGenericItems({ ...base, ...t }, a)
  const labels = (t: Partial<TargetInfo>) => build(t).map((e) => (e.kind === 'separator' ? '|' : e.label))
  const run = (t: Partial<TargetInfo>, id: string) => {
    for (const e of build(t)) if (e.kind !== 'separator' && e.kind !== 'submenu' && e.id === id) e.onSelect()
  }
  const disabledFlags = (t: Partial<TargetInfo>) => build(t).map((e) => e.kind !== 'separator' && e.kind !== 'submenu' && e.disabled === true)

  it('plain place: only Go to Home (none on Home itself)', () => {
    expect(labels({})).toEqual(['Go to Home'])
    expect(labels({ isHome: true })).toEqual([])
  })
  it('selected text: Copy and Search', () => {
    expect(labels({ selection: ' hello world ', isHome: true })).toEqual(['Copy', 'Search for “hello world”'])
    calls.length = 0
    run({ selection: ' hello world ' }, 'copy')
    run({ selection: ' hello world ' }, 'search')
    expect(calls).toEqual(['copy:hello world', 'search:hello world'])
  })
  it('editable field: Cut and Copy need a selection, Paste and Select all always work', () => {
    expect(labels({ editable: true, isHome: true })).toEqual(['Cut', 'Copy', 'Paste', 'Select all'])
    expect(disabledFlags({ editable: true, isHome: true })).toEqual([true, true, false, false])
    expect(disabledFlags({ editable: true, editableHasSelection: true, isHome: true })).toEqual([false, false, false, false])
    calls.length = 0
    run({ editable: true }, 'paste')
    expect(calls).toEqual(['edit:paste'])
  })
  it('link: Open link and Copy link', () => {
    expect(labels({ linkHref: 'https://x.test/', isHome: true })).toEqual(['Open link', 'Copy link'])
    calls.length = 0
    run({ linkHref: 'https://x.test/' }, 'copy-link')
    expect(calls).toEqual(['copy:https://x.test/'])
  })
})

describe('Ask Claudio snapshot', () => {
  it('builds a capped, whitespace-collapsed snapshot with fallbacks', () => {
    const s = buildSnapshot({ screen: ' Orazio ', title: 'Run', text: `a\n\n  b ${'z'.repeat(SNAPSHOT_MAX_CHARS * 2)}`, selection: '' })
    expect(s.screen).toBe('Orazio')
    expect(s.subject).toBe('Run')
    expect(s.text.length).toBeLessThanOrEqual(SNAPSHOT_MAX_CHARS)
    expect(s.text.startsWith('a b z')).toBe(true)
    expect(buildSnapshot({ screen: '', text: '' })).toMatchObject({ screen: 'Home', subject: 'The whole screen' })
    expect(buildSnapshot({ screen: 'X', subject: 'S', title: 'T', text: '' }).subject).toBe('S')
  })
  it('renders the text block and the AI input (instruction public, screen separate)', () => {
    const snap = buildSnapshot({ screen: 'Home', subject: 'Next block', selection: 'sel', text: 'hello' })
    expect(snapshotToText(snap)).toBe('Screen: Home\nAbout: Next block\nSelected text: sel\n\nVisible text:\nhello')
    const input = buildAskInput(snap, ' why? ')
    expect(input.map((p) => p.source)).toEqual(['instruction', 'screen'])
    expect(input[0]!.text).toContain(ASK_INSTRUCTION)
    expect(input[0]!.text).toContain('Question: why?')
    expect(input[1]!.text).not.toContain('Question')
    expect(buildAskInput(snap, '')[0]!.text).toBe(ASK_INSTRUCTION)
  })
  it('failure wording is calm and specific', () => {
    expect(askFailureText('screen-summary', { queued: true })).toMatch(/Ollama/)
    expect(askFailureText('screen-ask', { queued: true })).toMatch(/Claude isn't available/)
    expect(askFailureText('screen-ask', { error: 'privacy: summary rejected' })).toBe('This could not be summarised safely, so nothing was sent.')
  })
})
