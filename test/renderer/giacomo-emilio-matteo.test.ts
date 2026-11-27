import { describe, expect, it } from 'vitest'
import type { GameEntry } from '../../src/main/games/types'
import type { WeatherHour } from '../../src/main/wiring/types'
import type { MailDay } from '../../src/shared/types'
import { accountLine, parseRuleList, groupByDay, lookAtThis, senderName, statusLine, toRows, webmailUrl, SOGO_WEBMAIL_URL, shiftDate } from '../../src/renderer/emilio/model'
import { coverUrl, launchRequest, tileInitials, validateNewGame, visibleGames } from '../../src/renderer/giacomo/model'
import { conditionText, nextHours, outlook, rainSuggestion } from '../../src/renderer/matteo/model'

const game = (name: string, extra: Partial<GameEntry> = {}): GameEntry => ({ id: name, name, source: 'manual', cover: null, launch: '', ...extra })

describe('giacomo model', () => {
  it('sorts by name and filters', () => {
    const list = [game('Zelda'), game('alpha'), game('Beta')]
    expect(visibleGames(list, '').map((g) => g.name)).toEqual(['alpha', 'Beta', 'Zelda'])
    expect(visibleGames(list, ' ET ').map((g) => g.name)).toEqual(['Beta'])
  })
  it('builds file urls for local covers only', () => {
    expect(coverUrl('C:\\Steam\\a b\\x.jpg')).toBe('file:///C:/Steam/a%20b/x.jpg')
    expect(coverUrl(null)).toBeNull()
    expect(coverUrl('https://x/y.jpg')).toBeNull()
  })
  it('launch requests and initials', () => {
    expect(launchRequest(game('A', { source: 'steam', appId: '10' }))).toEqual({ appId: '10' })
    expect(launchRequest(game('B', { id: 'm1' }))).toEqual({ manualId: 'm1' })
    expect(tileInitials('half life 2')).toBe('HL')
  })
  it('validates a new game', () => {
    expect(validateNewGame('G', 'C:\\Games\\g.exe')).toEqual({})
    expect(validateNewGame(' ', 'g.exe')).toEqual({ name: expect.any(String), exePath: expect.any(String) })
  })
})

const day = (date: string, items: MailDay['items']): MailDay => ({ id: date, type: 'mail-day', date, items, private: true }) as unknown as MailDay
const item = (id: string, importance: 'important' | 'normal' | 'low', over: Record<string, unknown> = {}): MailDay['items'][number] =>
  ({ account: 'gmail', messageId: id, from: 'A <a@x.at>', subject: id, date: '2026-11-26T10:00:00Z', summary: 's', importance, ...over }) as MailDay['items'][number]

describe('emilio model', () => {
  const rows = toRows([
    day('2026-11-26', [item('a', 'normal', { corrected: 'important' }), item('b', 'low')]),
    day('2026-11-10', [item('old', 'important', { date: '2026-11-10T10:00:00Z' })]),
  ])
  it('corrections win and look-at-this is recent and important', () => {
    expect(rows.find((r) => r.messageId === 'a')?.level).toBe('important')
    expect(lookAtThis(rows, '2026-11-26').map((r) => r.messageId)).toEqual(['a'])
  })
  it('groups by day, newest first', () => {
    expect(groupByDay(rows).map((g) => g.day)).toEqual(['2026-11-26', '2026-11-10'])
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28')
  })
  it('webmail links', () => {
    expect(webmailUrl({ account: 'sogo', messageId: 'x' })).toBe(SOGO_WEBMAIL_URL)
    expect(webmailUrl({ account: 'gmail', messageId: '<abc@mail.x>' })).toBe('https://mail.google.com/mail/u/0/#search/rfc822msgid:abc%40mail.x')
  })
  it('sender, status and rule lists', () => {
    expect(senderName('"Ann Lee" <ann@x.at>')).toBe('Ann Lee')
    expect(senderName('ann@x.at')).toBe('ann@x.at')
    expect(statusLine({ configured: false, syncing: false, lastRun: null, lastError: null })).toBe('Not set up yet')
    expect(statusLine({ configured: true, syncing: false, lastRun: null, lastError: 'boom' })).toContain('will try again')
    expect(parseRuleList('a@x.at\n\n A@x.at, b')).toEqual(['a@x.at', 'b'])
  })
})

const hour = (time: string, p: number): WeatherHour => ({ time, temperature: 10, precipitationProbability: p, weatherCode: 0 })

describe('matteo model', () => {
  it('words for codes', () => {
    expect(conditionText(0)).toBe('Clear')
    expect(conditionText(95)).toBe('Thunderstorm')
  })
  it('next hours start at the current hour', () => {
    const hs = [hour('2026-11-26T08:00:00Z', 0), hour('2026-11-26T09:00:00Z', 0), hour('2026-11-26T10:00:00Z', 0)]
    expect(nextHours(hs, new Date('2026-11-26T09:30:00Z'), 2).map((h) => h.time)).toEqual(['2026-11-26T09:00:00Z', '2026-11-26T10:00:00Z'])
  })
  it('outlook skips today; rain advice needs 50 percent', () => {
    const d = (date: string) => ({ date, tMax: 1, tMin: 0, precipitationProbabilityMax: 0, weatherCode: 0 })
    expect(outlook([d('2026-11-26'), d('2026-11-27'), d('2026-11-28'), d('2026-11-29'), d('2026-11-30')], '2026-11-26').map((x) => x.date)).toEqual(['2026-11-27', '2026-11-28', '2026-11-29'])
    expect(rainSuggestion([hour('2026-11-26T09:00:00Z', 20)])).toBeNull()
    expect(rainSuggestion([hour('2026-11-26T09:00:00Z', 20), hour('2026-11-26T11:00:00Z', 70)])).toContain('12:00')
  })
})

describe('per-account mail line', () => {
  it('shows each account on its own', () => {
    expect(accountLine(undefined, false)).toBe('Not synced yet')
    expect(accountLine({ lastSync: '2026-11-27T08:00:00Z', lastError: null, fetched: 3 }, false)).toMatch(/Last sync 09:00, 3 new mails/)
    expect(accountLine({ lastSync: null, lastError: 'gmail: could not fetch mail (x)', fetched: 0 }, false)).toContain('did not work')
    expect(accountLine(undefined, true)).toBe('Syncing now')
  })
})
