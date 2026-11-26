import { describe, expect, it } from 'vitest'
import { extractWhen, resolveDatePhrase } from '../../../src/shared/command/dates'

/** Thursday 2026-11-26, 10:00 Vienna. */
const NOW = '2026-11-26T10:00:00+01:00'
const r = (phrase: string, now = NOW) => resolveDatePhrase(phrase, now)

describe('resolveDatePhrase: relative days', () => {
  it('today, tomorrow, day after tomorrow', () => {
    expect(r('today')).toEqual({ date: '2026-11-26' })
    expect(r('tomorrow')).toEqual({ date: '2026-11-27' })
    expect(r('day after tomorrow')).toEqual({ date: '2026-11-28' })
  })
  it('weekday names are the nearest occurrence, today included', () => {
    expect(r('friday')).toEqual({ date: '2026-11-27' })
    expect(r('thursday')).toEqual({ date: '2026-11-26' })
    expect(r('monday')).toEqual({ date: '2026-11-30' })
    expect(r('Sunday')).toEqual({ date: '2026-11-29' })
  })
  it('next <weekday> is the one in the following week', () => {
    expect(r('next monday')).toEqual({ date: '2026-11-30' })
    expect(r('next friday')).toEqual({ date: '2026-12-04' })
    expect(r('next thursday')).toEqual({ date: '2026-12-03' })
  })
  it('next monday differs from monday when today is a Monday', () => {
    const monday = '2026-11-23T10:00:00+01:00'
    expect(r('monday', monday)).toEqual({ date: '2026-11-23' })
    expect(r('next monday', monday)).toEqual({ date: '2026-11-30' })
    expect(r('friday', monday)).toEqual({ date: '2026-11-27' })
    expect(r('next friday', monday)).toEqual({ date: '2026-12-04' })
    expect(r('next sunday', monday)).toEqual({ date: '2026-12-06' })
  })
  it('in N days / weeks / hours', () => {
    expect(r('in 2 days')).toEqual({ date: '2026-11-28' })
    expect(r('in 2 weeks')).toEqual({ date: '2026-12-10' })
    expect(r('in 3 hours')).toEqual({ date: '2026-11-26', time: '13:00' })
  })
})

describe('resolveDatePhrase: explicit dates', () => {
  it('27.11., 27.11.2026, 2026-11-27', () => {
    expect(r('27.11.')).toEqual({ date: '2026-11-27' })
    expect(r('27.11.2026')).toEqual({ date: '2026-11-27' })
    expect(r('2026-11-27')).toEqual({ date: '2026-11-27' })
  })
  it('a past day and month without year means next year', () => {
    expect(r('1.1.')).toEqual({ date: '2027-01-01', yearRolled: true })
    expect(r('26.11.')).toEqual({ date: '2026-11-26' })
    expect(r('25.11.')).toEqual({ date: '2027-11-25', yearRolled: true })
    expect(r('1.1.2027')).toEqual({ date: '2027-01-01' })
  })
  it('27.11 without the trailing dot works when a time follows', () => {
    expect(r('27.11 14:30')).toEqual({ date: '2026-11-27', time: '14:30' })
    expect(r('27.11')).toBeNull()
  })
  it('rejects impossible dates', () => {
    expect(r('31.2.')).toBeNull()
    expect(r('2026-02-30')).toBeNull()
    expect(r('29.2.2027')).toBeNull()
  })
})

describe('resolveDatePhrase: times', () => {
  it.each([
    ['tomorrow 7', '07:00'],
    ['tomorrow 7:00', '07:00'],
    ['tomorrow 07:00', '07:00'],
    ['tomorrow 19h', '19:00'],
    ['tomorrow 7pm', '19:00'],
    ['tomorrow 7 pm', '19:00'],
    ['tomorrow 7am', '07:00'],
    ['tomorrow 7:30pm', '19:30'],
    ['tomorrow noon', '12:00'],
    ['tomorrow 12am', '00:00'],
    ['tomorrow 12pm', '12:00'],
    ['tomorrow at 7', '07:00'],
    ['7:00 tomorrow', '07:00'],
  ])('%s -> %s', (phrase, time) => {
    expect(r(phrase)).toEqual({ date: '2026-11-27', time })
  })
  it('7.30 and 7h30', () => {
    expect(r('tomorrow 7.30')).toEqual({ date: '2026-11-27', time: '07:30' })
    expect(r('tomorrow 7h30')).toEqual({ date: '2026-11-27', time: '07:30' })
    expect(r('tomorrow 19h')).toEqual({ date: '2026-11-27', time: '19:00' })
  })
  it('time ranges', () => {
    expect(r('27.11. 14:30-15:15')).toEqual({ date: '2026-11-27', time: '14:30', endTime: '15:15' })
    expect(r('27.11. 14:30 - 15:15')).toEqual({ date: '2026-11-27', time: '14:30', endTime: '15:15' })
  })
  it('a time alone is its next occurrence', () => {
    expect(r('7pm')).toEqual({ date: '2026-11-26', time: '19:00' })
    expect(r('7:00')).toEqual({ date: '2026-11-27', time: '07:00' })
    expect(r('at 7')).toEqual({ date: '2026-11-27', time: '07:00' })
  })
  it('rejects invalid times', () => {
    expect(r('tomorrow 25:00')).toBeNull()
    expect(r('tomorrow 13pm')).toBeNull()
    expect(r('tomorrow 7:75')).toBeNull()
  })
})

describe('resolveDatePhrase: German', () => {
  it('relative days and weekdays', () => {
    expect(r('heute')).toEqual({ date: '2026-11-26' })
    expect(r('morgen')).toEqual({ date: '2026-11-27' })
    expect(r('übermorgen')).toEqual({ date: '2026-11-28' })
    expect(r('Montag')).toEqual({ date: '2026-11-30' })
    expect(r('Mittwoch')).toEqual({ date: '2026-12-02' })
    expect(r('nächsten Freitag')).toEqual({ date: '2026-12-04' })
    expect(r('in 2 Tagen')).toEqual({ date: '2026-11-28' })
    expect(r('in 3 Stunden')).toEqual({ date: '2026-11-26', time: '13:00' })
  })
  it('times', () => {
    expect(r('morgen um 7')).toEqual({ date: '2026-11-27', time: '07:00' })
    expect(r('Montag um 7 Uhr')).toEqual({ date: '2026-11-30', time: '07:00' })
    expect(r('am 27.11. um 8:30')).toEqual({ date: '2026-11-27', time: '08:30' })
    expect(r('morgen Mittag')).toEqual({ date: '2026-11-27', time: '12:00' })
  })
})

describe('resolveDatePhrase: Italian', () => {
  it('relative days and weekdays', () => {
    expect(r('oggi')).toEqual({ date: '2026-11-26' })
    expect(r('domani')).toEqual({ date: '2026-11-27' })
    expect(r('dopodomani')).toEqual({ date: '2026-11-28' })
    expect(r('lunedì')).toEqual({ date: '2026-11-30' })
    expect(r('lunedi')).toEqual({ date: '2026-11-30' })
    expect(r('venerdì prossimo')).toEqual({ date: '2026-12-04' })
    expect(r('tra 2 giorni')).toEqual({ date: '2026-11-28' })
    expect(r('fra 3 ore')).toEqual({ date: '2026-11-26', time: '13:00' })
  })
  it('times', () => {
    expect(r('domani alle 7')).toEqual({ date: '2026-11-27', time: '07:00' })
    expect(r('domani alle ore 7')).toEqual({ date: '2026-11-27', time: '07:00' })
    expect(r('sabato alle 18:30')).toEqual({ date: '2026-11-28', time: '18:30' })
    expect(r('domani mezzogiorno')).toEqual({ date: '2026-11-27', time: '12:00' })
  })
})

describe('resolveDatePhrase: rollover and DST', () => {
  it('year rollover', () => {
    const newYearsEve = '2026-12-31T22:00:00+01:00'
    expect(r('tomorrow', newYearsEve)).toEqual({ date: '2027-01-01' })
    expect(r('in 3 hours', newYearsEve)).toEqual({ date: '2027-01-01', time: '01:00' })
    expect(r('friday', newYearsEve)).toEqual({ date: '2027-01-01' })
    expect(r('next monday', newYearsEve)).toEqual({ date: '2027-01-04' })
  })
  it('month and leap-day rollover', () => {
    expect(r('tomorrow', '2026-11-30T10:00:00+01:00')).toEqual({ date: '2026-12-01' })
    expect(r('tomorrow', '2028-02-28T10:00:00+01:00')).toEqual({ date: '2028-02-29' })
    expect(r('in 2 days', '2028-02-28T10:00:00+01:00')).toEqual({ date: '2028-03-01' })
    expect(r('in 2 days', '2027-02-27T10:00:00+01:00')).toEqual({ date: '2027-03-01' })
  })
  it('hours are real elapsed hours across the spring-forward night', () => {
    // 23:30 CET + 3 h = 03:30 CEST (02:00-03:00 does not exist).
    expect(r('in 3 hours', '2026-03-28T23:30:00+01:00')).toEqual({ date: '2026-03-29', time: '03:30' })
    expect(r('tomorrow', '2026-03-28T23:30:00+01:00')).toEqual({ date: '2026-03-29' })
    expect(r('in 2 days', '2026-03-28T10:00:00+01:00')).toEqual({ date: '2026-03-30' })
  })
  it('hours across the fall-back night', () => {
    // 21:30Z + 3 h = 00:30Z = 02:30 CEST; and 2 h later (01:00Z) the clocks go back, so +4 h lands on 02:30 CET.
    expect(r('in 3 hours', '2026-10-24T23:30:00+02:00')).toEqual({ date: '2026-10-25', time: '02:30' })
    expect(r('in 4 hours', '2026-10-24T23:30:00+02:00')).toEqual({ date: '2026-10-25', time: '02:30' })
  })
})

describe('resolveDatePhrase: refusals', () => {
  it.each(['', 'banana', 'tomorrow maybe', 'monday tuesday', 'tomorrow today', 'next', 'in 2 parsecs', '7 8'])(
    '%j is not a date phrase',
    (phrase) => {
      expect(r(phrase)).toBeNull()
    },
  )
})

describe('extractWhen', () => {
  it('splits the title from the trailing phrase', () => {
    expect(extractWhen('run 6 km tomorrow 7:00', NOW)).toEqual({ title: 'run 6 km', date: '2026-11-27', time: '07:00' })
    expect(extractWhen('Termin beim Arzt am 2.12. um 8:30', NOW)).toEqual({
      title: 'Termin beim Arzt',
      date: '2026-12-02',
      time: '08:30',
    })
  })
  it('needs a date word, not just a time', () => {
    expect(extractWhen('meeting 7:00', NOW)).toBeNull()
    expect(extractWhen('bench 5 7', NOW)).toBeNull()
  })
  it('needs a title in front', () => {
    expect(extractWhen('tomorrow 7:00', NOW)).toBeNull()
  })
})
