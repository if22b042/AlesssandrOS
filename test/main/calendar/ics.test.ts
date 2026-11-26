import { describe, expect, it } from 'vitest'
import { parseIcs } from '../../../src/main/calendar/ics'

/** Synthetic VTIMEZONE with real EU DST rules (no real timetable data). */
const VIENNA_TZ = [
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Vienna',
  'BEGIN:STANDARD',
  'DTSTART:19701025T030000',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU;BYHOUR=3',
  'END:STANDARD',
  'BEGIN:DAYLIGHT',
  'DTSTART:19700329T020000',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU;BYHOUR=2',
  'END:DAYLIGHT',
  'END:VTIMEZONE',
]

function calendar(lines: (string | string[])[], withZone = false): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Synthetic//EN',
    ...(withZone ? VIENNA_TZ : []),
    ...lines.flat(Infinity),
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}

function event(lines: string[]): string[] {
  return ['BEGIN:VEVENT', ...lines, 'END:VEVENT']
}

function weekly(lines: string[]): string[] {
  return event([
    'UID:weekly-lecture',
    'DTSTAMP:20261126T090000Z',
    'DTSTART;TZID=Europe/Vienna:20260322T100000',
    'DTEND;TZID=Europe/Vienna:20260322T110000',
    'SUMMARY:Algorithms',
    'RRULE:FREQ=WEEKLY;COUNT=4;BYDAY=SU',
    ...lines,
  ])
}

describe('parseIcs: content lines', () => {
  it('reads a plain event with Vienna TZID', () => {
    const parsed = parseIcs(
      calendar(
        event([
          'UID:lecture-1',
          'DTSTAMP:20261126T090000Z',
          'DTSTART;TZID=Europe/Vienna:20261130T100000',
          'DTEND;TZID=Europe/Vienna:20261130T113000',
          'SUMMARY:Algorithms',
        ]),
        true,
      ),
    )
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({
      uid: 'lecture-1',
      summary: 'Algorithms',
      start: '2026-11-30T10:00:00+01:00',
      end: '2026-11-30T11:30:00+01:00',
      categories: [],
    })
  })

  it('unfolds lines and unescapes commas and semicolons', () => {
    const parsed = parseIcs(
      calendar(
        event([
          'UID:escape-1',
          'DTSTART:20261130T100000',
          'DTEND:20261130T110000',
          'SUMMARY:Math\\, Stat\\; Stochastics',
          'DESCRIPTION:First line\\nsecond\\, part\\; here',
          'LOCATION:Room\\, A\\; side',
        ]),
      ),
    )
    expect(parsed[0]?.summary).toBe('Math, Stat; Stochastics')
    expect(parsed[0]?.location).toBe('Room, A; side')
    expect(parsed[0]?.description).toBe('First line\nsecond, part; here')
  })

  it('unfolds RFC 5545 folded content lines', () => {
    const parsed = parseIcs(
      calendar(
        event([
          'UID:fold-1',
          'DTSTART:20261130T100000',
          'DTEND:20261130T110000',
          'SUMMARY:This is a very long ',
          ' title that is folded across lines',
          'DESCRIPTION:Über ',
          ' zwei Zeilen',
        ]),
      ),
    )
    expect(parsed[0]?.summary).toBe('This is a very long title that is folded across lines')
    expect(parsed[0]?.description).toBe('Über zwei Zeilen')
  })

  it('keeps UTF-8 umlauts and non-Latin titles', () => {
    const parsed = parseIcs(
      calendar(
        event([
          'UID:umlaut-1',
          'DTSTART:20261130T100000',
          'DTEND:20261130T110000',
          'SUMMARY:Mathematische Analysis – Übung',
          'LOCATION:Gründerzentrum',
        ]),
      ),
    )
    expect(parsed[0]?.summary).toBe('Mathematische Analysis – Übung')
    expect(parsed[0]?.location).toBe('Gründerzentrum')
  })

  it('converts UTC (Z) times to the Vienna offset, including summer time', () => {
    const parsed = parseIcs(
      calendar([
        ...event([
          'UID:utc-winter',
          'DTSTART:20261130T090000Z',
          'DTEND:20261130T100000Z',
          'SUMMARY:Winter',
        ]),
        ...event(['UID:utc-summer', 'DTSTART:20260630T090000Z', 'DTEND:20260630T100000Z', 'SUMMARY:Summer']),
      ]),
    )
    expect(parsed.map((e) => e.start)).toEqual(['2026-11-30T10:00:00+01:00', '2026-06-30T11:00:00+02:00'])
  })

  it('treats floating times as Vienna wall-clock times', () => {
    const parsed = parseIcs(
      calendar(event(['UID:float-1', 'DTSTART:20260630T100000', 'DTEND:20260630T110000', 'SUMMARY:Floating'])),
    )
    expect(parsed[0]?.start).toBe('2026-06-30T10:00:00+02:00')
  })

  it('reads CATEGORIES and STATUS', () => {
    const parsed = parseIcs(
      calendar(
        event([
          'UID:status-1',
          'DTSTART:20261130T100000',
          'DTEND:20261130T110000',
          'SUMMARY:Cancelled lecture',
          'CATEGORIES:Prüfung\\;Exam,WS2026',
          'STATUS:CANCELLED',
        ]),
      ),
    )
    expect(parsed[0]?.categories).toEqual(['Prüfung;Exam', 'WS2026'])
    expect(parsed[0]?.status).toBe('CANCELLED')
  })

  it('skips all-day events and counts them', () => {
    const parsed = parseIcs(
      calendar([
        ...event([
          'UID:allday-1',
          'DTSTART;VALUE=DATE:20261130',
          'DTEND;VALUE=DATE:20261201',
          'SUMMARY:Holiday',
        ]),
        ...event(['UID:timed-1', 'DTSTART:20261130T100000', 'DTEND:20261130T110000', 'SUMMARY:Lecture']),
      ]),
    )
    expect(parsed.map((e) => e.uid)).toEqual(['timed-1'])
    expect(parsed.skipped).toBe(1)
    expect([...parsed]).toHaveLength(1)
  })
})

describe('parseIcs: recurrence', () => {
  it('keeps 10:00 local across the DST change of a weekly series', () => {
    const parsed = parseIcs(calendar([weekly([])], true))
    expect(parsed.map((e) => e.start)).toEqual([
      '2026-03-22T10:00:00+01:00',
      '2026-03-29T10:00:00+02:00',
      '2026-04-05T10:00:00+02:00',
      '2026-04-12T10:00:00+02:00',
    ])
    expect(parsed.map((e) => e.uid)).toEqual([
      'weekly-lecture#2026-03-22T10:00:00+01:00',
      'weekly-lecture#2026-03-29T10:00:00+02:00',
      'weekly-lecture#2026-04-05T10:00:00+02:00',
      'weekly-lecture#2026-04-12T10:00:00+02:00',
    ])
  })

  it('honours EXDATE', () => {
    const parsed = parseIcs(
      calendar([weekly(['EXDATE;TZID=Europe/Vienna:20260405T100000'])], true),
    )
    expect(parsed.map((e) => e.start)).toEqual([
      '2026-03-22T10:00:00+01:00',
      '2026-03-29T10:00:00+02:00',
      '2026-04-12T10:00:00+02:00',
    ])
  })

  it('does not let an EXDATE on the same day but a different instant drop DTSTART', () => {
    const parsed = parseIcs(
      calendar([weekly(['EXDATE;TZID=Europe/Vienna:20260322T090000'])], true),
    )
    expect(parsed.map((e) => e.start)).toEqual([
      '2026-03-22T10:00:00+01:00',
      '2026-03-29T10:00:00+02:00',
      '2026-04-05T10:00:00+02:00',
      '2026-04-12T10:00:00+02:00',
    ])
  })

  it('honours an EXDATE naming the same instant in UTC', () => {
    const parsed = parseIcs(
      calendar([weekly(['EXDATE:20260405T080000Z'])], true),
    )
    expect(parsed.map((e) => e.start)).toEqual([
      '2026-03-22T10:00:00+01:00',
      '2026-03-29T10:00:00+02:00',
      '2026-04-12T10:00:00+02:00',
    ])
  })

  it('moves a single overridden instance and keeps its identity slot', () => {
    const parsed = parseIcs(
      calendar(
        [
          weekly([]),
          event([
            'UID:weekly-lecture',
            'RECURRENCE-ID;TZID=Europe/Vienna:20260405T100000',
            'DTSTAMP:20261126T090000Z',
            'DTSTART;TZID=Europe/Vienna:20260405T140000',
            'DTEND;TZID=Europe/Vienna:20260405T150000',
            'SUMMARY:Algorithms (moved)',
            'LOCATION:Online',
          ]),
        ],
        true,
      ),
    )
    const moved = parsed.find((e) => e.recurrenceId !== undefined)
    expect(moved).toMatchObject({
      uid: 'weekly-lecture#2026-04-05T14:00:00+02:00',
      summary: 'Algorithms (moved)',
      start: '2026-04-05T14:00:00+02:00',
      end: '2026-04-05T15:00:00+02:00',
      recurrenceId: '2026-04-05T10:00:00+02:00',
      location: 'Online',
    })
    expect(parsed).toHaveLength(4)
  })

  it('includes RDATE occurrences', () => {
    const parsed = parseIcs(
      calendar(
        [
          event([
            'UID:rdate-1',
            'DTSTAMP:20261126T090000Z',
            'DTSTART;TZID=Europe/Vienna:20261130T100000',
            'DTEND;TZID=Europe/Vienna:20261130T110000',
            'SUMMARY:Extra',
            'RDATE;TZID=Europe/Vienna:20261207T100000',
          ]),
        ],
        true,
      ),
    )
    expect(parsed.map((e) => e.start)).toEqual(['2026-11-30T10:00:00+01:00', '2026-12-07T10:00:00+01:00'])
  })

  it('stops expanding after two years', () => {
    const parsed = parseIcs(
      calendar(
        [
          event([
            'UID:long-series',
            'DTSTART:20260101T100000',
            'DTEND:20260101T110000',
            'SUMMARY:Long',
            'RRULE:FREQ=WEEKLY;BYDAY=TH',
          ]),
        ],
      ),
    )
    expect(parsed).toHaveLength(105)
    expect(parsed.at(-1)?.start).toBe('2027-12-30T10:00:00+01:00')
  })
})
