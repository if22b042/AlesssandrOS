import { describe, expect, it } from 'vitest'
import type { ActivitySegment, EvidenceRules, StatusLookup } from '../../src/shared/rituals'
import {
  catchUpSummary,
  celebrationDue,
  concreteBlocks,
  consistency,
  dayTotals,
  DEFAULT_EVIDENCE_RULES,
  evidenceStatus,
  makeEvidenceRules,
  missedBlocks,
  NO_GOAL,
  normaliseProcess,
  onPlanMinutes,
  ritualMode,
  timeSinks,
} from '../../src/shared/rituals'
import type { Block, Workout } from '../../src/shared/types'

const meta = {
  id: '01JDXK2V8M3QZ7R5T9WBN4C6HA',
  created: '2026-11-26T10:00:00+01:00',
  updated: '2026-11-26T10:00:00+01:00',
  device: 'test',
}

function block(overrides: Partial<Block> = {}): Block {
  return {
    ...meta,
    type: 'block',
    title: 'Study',
    start: '2026-11-26T10:00:00+01:00',
    end: '2026-11-26T11:00:00+01:00',
    kind: 'study',
    outdoor: false,
    source: 'plan',
    status: 'planned',
    ...overrides,
  }
}

function segment(overrides: Partial<ActivitySegment> = {}): ActivitySegment {
  return {
    process: 'SumatraPDF',
    title: 'paper.pdf',
    start: '2026-11-26T10:00:00+01:00',
    end: '2026-11-26T11:00:00+01:00',
    idle: false,
    ...overrides,
  }
}

function workout(overrides: Partial<Workout> = {}): Workout {
  return {
    ...meta,
    type: 'workout',
    sport: 'lifting',
    title: 'Lift',
    start: '2026-11-26T10:00:00+01:00',
    sets: [],
    splits: [],
    private: true,
    ...overrides,
  }
}

const none = () => 'none' as const

describe('DEFAULT_EVIDENCE_RULES', () => {
  it('has the specified study and project rules', () => {
    expect(DEFAULT_EVIDENCE_RULES.study).toEqual({
      processes: ['AcroRd32', 'Acrobat', 'SumatraPDF', 'AlessandrOS', 'electron'],
      titleIncludes: ['moodle', '.pdf'],
    })
    expect(DEFAULT_EVIDENCE_RULES.project).toEqual({
      processes: ['Code', 'WindowsTerminal', 'idea64'],
      titleIncludes: ['localhost'],
    })
  })

  it('leaves game and the other kinds with no rules by default', () => {
    for (const kind of ['game', 'lecture', 'appointment', 'other', 'training'] as const) {
      expect(DEFAULT_EVIDENCE_RULES[kind]).toEqual({ processes: [], titleIncludes: [] })
    }
  })

  it('accepts a game process list without mutating the defaults', () => {
    const rules = makeEvidenceRules(['Steam.exe', 'ELDENRING'])
    expect(rules.game.processes).toEqual(['Steam.exe', 'ELDENRING'])
    expect(DEFAULT_EVIDENCE_RULES.game.processes).toEqual([])
    expect(rules.study).toEqual(DEFAULT_EVIDENCE_RULES.study)
  })

  it('normalises process names case-insensitively without .exe', () => {
    expect(normaliseProcess('  ACROrd32.EXE  ')).toBe('acrord32')
    expect(normaliseProcess('Steam')).toBe('steam')
  })
})

describe('onPlanMinutes (FR-TIT-09)', () => {
  it('counts only matching non-idle minutes inside the block', () => {
    const b = block()
    expect(
      onPlanMinutes(b, [
        segment({ process: 'SumatraPDF', start: '2026-11-26T10:00:00+01:00', end: '2026-11-26T10:36:00+01:00' }),
        segment({ process: 'chrome.exe', title: 'YouTube', start: '2026-11-26T10:36:00+01:00', end: '2026-11-26T11:00:00+01:00' }),
      ]),
    ).toBe(36)
  })

  it('clips segments at both block boundaries', () => {
    expect(
      onPlanMinutes(
        block({ kind: 'project' }),
        [segment({ process: 'Code', start: '2026-11-26T09:50:00+01:00', end: '2026-11-26T10:15:00+01:00' })],
      ),
    ).toBe(15)
  })

  it('ignores idle segments even when the process matches', () => {
    expect(onPlanMinutes(block(), [segment({ idle: true })])).toBe(0)
  })

  it('is case-insensitive and ignores a .exe suffix on the process', () => {
    expect(onPlanMinutes(block(), [segment({ process: ' acroRD32.EXE ' })])).toBe(60)
  })

  it('matches titleIncludes patterns like Moodle and .pdf case-insensitively', () => {
    expect(onPlanMinutes(block(), [segment({ process: 'chrome', title: 'MOODLE quiz' })])).toBe(60)
    expect(onPlanMinutes(block(), [segment({ process: 'chrome', title: 'Paper.PDF' })])).toBe(60)
  })

  it('matches localhost titles for project blocks', () => {
    expect(
      onPlanMinutes(
        block({ kind: 'project' }),
        [segment({ process: 'chrome', title: 'LocalHost:3000' })],
      ),
    ).toBe(60)
  })

  it('returns zero for kinds without evidence rules', () => {
    for (const kind of ['lecture', 'appointment', 'other', 'training'] as const) {
      expect(onPlanMinutes(block({ kind }), [segment()])).toBe(0)
    }
  })

  it('uses the rules supplied by the caller for game blocks', () => {
    const rules = makeEvidenceRules(['Steam'])
    expect(onPlanMinutes(block({ kind: 'game' }), [segment({ process: 'steam.exe' })], rules)).toBe(60)
    expect(onPlanMinutes(block({ kind: 'game' }), [segment({ process: 'steam.exe' })])).toBe(0)
  })

  it('sums several non-overlapping matching segments', () => {
    expect(
      onPlanMinutes(block(), [
        segment({ start: '2026-11-26T10:00:00+01:00', end: '2026-11-26T10:20:00+01:00' }),
        segment({ start: '2026-11-26T10:20:00+01:00', end: '2026-11-26T10:40:00+01:00' }),
      ]),
    ).toBe(40)
  })

  it('ignores segments entirely outside the block window', () => {
    expect(
      onPlanMinutes(block(), [
        segment({ start: '2026-11-26T09:00:00+01:00', end: '2026-11-26T09:30:00+01:00' }),
        segment({ start: '2026-11-26T11:30:00+01:00', end: '2026-11-26T12:00:00+01:00' }),
      ]),
    ).toBe(0)
  })
})

describe('evidenceStatus (FR-TIT-09, FR-CAR-08)', () => {
  const study = () => block()

  it('marks exactly 60 % on-plan as auto-done', () => {
    expect(evidenceStatus(study(), [segment({ end: '2026-11-26T10:36:00+01:00' })], [])).toBe('auto-done')
  })

  it('marks just under 60 % as partly', () => {
    expect(
      evidenceStatus(study(), [segment({ end: '2026-11-26T10:35:59+01:00' })], []),
    ).toBe('partly')
  })

  it('marks exactly 20 % as partly', () => {
    expect(evidenceStatus(study(), [segment({ end: '2026-11-26T10:12:00+01:00' })], [])).toBe('partly')
  })

  it('marks just under 20 % as none', () => {
    expect(evidenceStatus(study(), [segment({ end: '2026-11-26T10:11:59+01:00' })], [])).toBe('none')
  })

  it('marks a training block done when a workout has the same blockId', () => {
    const b = block({ kind: 'training' })
    expect(evidenceStatus(b, [], [workout({ blockId: b.id, start: '2026-12-01T10:00:00+01:00' })])).toBe('auto-done')
  })

  it('marks a training block done for a workout within +90 minutes', () => {
    expect(
      evidenceStatus(block({ kind: 'training' }), [], [workout({ start: '2026-11-26T11:30:00+01:00' })]),
    ).toBe('auto-done')
  })

  it('marks a training block done for a workout within -90 minutes', () => {
    expect(
      evidenceStatus(block({ kind: 'training' }), [], [workout({ start: '2026-11-26T08:30:00+01:00' })]),
    ).toBe('auto-done')
  })

  it('ignores a workout 91 minutes away from the training block', () => {
    expect(
      evidenceStatus(block({ kind: 'training' }), [], [workout({ start: '2026-11-26T11:31:00+01:00' })]),
    ).toBe('none')
  })

  it('does not use workout evidence for a non-training block', () => {
    expect(evidenceStatus(study(), [], [workout({ blockId: meta.id })])).toBe('none')
  })

  it('passes through done, skipped and cancelled statuses unchanged', () => {
    expect(evidenceStatus(block({ status: 'done' }), [], [])).toBe('done')
    expect(evidenceStatus(block({ status: 'skipped' }), [segment()], [])).toBe('skipped')
    expect(evidenceStatus(block({ status: 'cancelled' }), [segment()], [])).toBe('cancelled')
  })
})

describe('missedBlocks (FR-ORA-12)', () => {
  const now = '2026-11-26T12:00:00+01:00'

  it('returns planned blocks that ended with no evidence', () => {
    const b = block({ end: '2026-11-26T11:00:00+01:00' })
    expect(missedBlocks([b], now, none)).toEqual([b])
  })

  it('excludes future and still-running blocks', () => {
    const future = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H1', start: '2026-11-26T13:00:00+01:00', end: '2026-11-26T14:00:00+01:00' })
    const running = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H2', end: '2026-11-26T13:00:00+01:00' })
    expect(missedBlocks([future, running], now, none)).toEqual([])
  })

  it('excludes blocks with evidence or a non-planned status', () => {
    const auto = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H1', end: '2026-11-26T11:00:00+01:00' })
    const done = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H2', end: '2026-11-26T11:00:00+01:00', status: 'done' })
    expect(missedBlocks([auto, done], now, (b) => (b.id === auto.id ? 'auto-done' : 'none'))).toEqual([])
  })

  it('includes a block ending exactly 7 days ago but not older', () => {
    const boundary = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H1', start: '2026-11-19T10:00:00+01:00', end: '2026-11-19T12:00:00+01:00' })
    const older = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H2', start: '2026-11-19T09:00:00+01:00', end: '2026-11-19T11:59:00+01:00' })
    expect(missedBlocks([older, boundary], now, none)).toEqual([boundary])
  })

  it('sorts the result by start time', () => {
    const late = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H1' })
    const early = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H2', start: '2026-11-26T08:00:00+01:00', end: '2026-11-26T09:00:00+01:00' })
    expect(missedBlocks([late, early], now, none).map((b) => b.id)).toEqual([early.id, late.id])
  })
})

describe('dayTotals', () => {
  it('sums planned minutes and scores done/auto-done/partly correctly', () => {
    const a = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H1' }) // 60 min
    const b = block({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H2',
      start: '2026-11-26T11:00:00+01:00',
      end: '2026-11-26T11:30:00+01:00',
    })
    const statuses: StatusLookup = {
      [a.id]: 'auto-done',
      [b.id]: { status: 'partly', onPlanMinutes: 12 },
    }
    const result = dayTotals([a, b], statuses, '2026-11-26')
    expect(result.plannedMinutes).toBe(90)
    expect(result.doneMinutes).toBe(72)
    expect(result.byStatus['auto-done']).toEqual([a.id])
    expect(result.byStatus['partly']).toEqual([b.id])
  })

  it('supports a lookup function and a Map', () => {
    const a = block()
    const fromFn = dayTotals([a], () => 'done', '2026-11-26')
    expect(fromFn.doneMinutes).toBe(60)
    const fromMap = dayTotals([a], new Map([[a.id, 'done' as const]]), '2026-11-26')
    expect(fromMap.doneMinutes).toBe(60)
  })

  it('caps partly minutes at the block duration', () => {
    const a = block()
    expect(dayTotals([a], { [a.id]: { status: 'partly', onPlanMinutes: 999 } }, '2026-11-26').doneMinutes).toBe(60)
  })

  it('groups ids by status and filters to the Vienna date', () => {
    const a = block()
    const otherDay = block({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H1',
      start: '2026-11-25T23:00:00+01:00',
      end: '2026-11-25T23:30:00+01:00',
    })
    const result = dayTotals([a, otherDay], { [a.id]: 'skipped', [otherDay.id]: 'done' }, '2026-11-26')
    expect(result.byStatus['skipped']).toEqual([a.id])
    expect(result.byStatus['done']).toEqual([])
    expect(result.plannedMinutes).toBe(60)
  })

  it('uses the Vienna date of an offset timestamp crossing midnight', () => {
    const a = block({ start: '2026-11-25T23:30:00Z', end: '2026-11-26T00:30:00Z' })
    expect(dayTotals([a], { [a.id]: 'done' }, '2026-11-26').plannedMinutes).toBe(60)
  })
})

describe('recurring blocks as concrete occurrences', () => {
  const series = block({
    id: '01JDXK2V8M3QZ7R5T9WBN4C6J2',
    start: '2026-11-17T10:00:00+01:00',
    end: '2026-11-17T11:00:00+01:00',
    recurrence: { freq: 'weekly', interval: 1, byWeekday: [2], exceptions: [] },
  })
  const occurrenceId = `${series.id}@2026-11-24`
  const now = '2026-11-26T12:00:00+01:00'

  it('expands a series into dated virtual blocks without a recurrence rule', () => {
    const concrete = concreteBlocks([series], '2026-11-24', '2026-11-24')
    expect(concrete).toHaveLength(1)
    expect(concrete[0]).toMatchObject({
      id: occurrenceId,
      seriesId: series.id,
      start: '2026-11-24T10:00:00+01:00',
      end: '2026-11-24T11:00:00+01:00',
    })
    expect(concrete[0]!.recurrence).toBeUndefined()
  })

  it('counts the Tuesday occurrence in dayTotals', () => {
    const totals = dayTotals([series], () => 'planned', '2026-11-24')
    expect(totals.plannedMinutes).toBe(60)
    expect(totals.byStatus['planned']).toEqual([occurrenceId])
  })

  it('reports the missed occurrence with its concrete id', () => {
    expect(missedBlocks([series], now, none).map((b) => b.id)).toEqual([occurrenceId])
  })

  it('lets a materialised done instance replace the virtual occurrence', () => {
    const instance = block({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6J3',
      seriesId: series.id,
      start: '2026-11-24T10:00:00+01:00',
      end: '2026-11-24T11:00:00+01:00',
      status: 'done',
    })
    expect(concreteBlocks([series, instance], '2026-11-24', '2026-11-24').map((b) => b.id)).toEqual([instance.id])
    expect(missedBlocks([series, instance], now, none)).toEqual([])
    expect(dayTotals([series, instance], () => 'done', '2026-11-24').doneMinutes).toBe(60)
  })
})

describe('timeSinks (FR-AL-02)', () => {
  const b = () => block()

  it('groups browser activity by site and returns the top N by minutes', () => {
    const sinks = timeSinks(
      [
        segment({ process: 'chrome.exe', title: 'youtube.com', start: '2026-11-26T10:00:00+01:00', end: '2026-11-26T10:30:00+01:00' }),
        segment({ process: 'CHROME', title: 'YOUTUBE feed', start: '2026-11-26T10:30:00+01:00', end: '2026-11-26T10:45:00+01:00' }),
        segment({ process: 'firefox.exe', title: 'reddit.com', start: '2026-11-26T10:45:00+01:00', end: '2026-11-26T11:00:00+01:00' }),
      ],
      [b()],
      '2026-11-26',
    )
    expect(sinks).toEqual([
      { key: 'chrome:youtube', process: 'chrome', site: 'youtube', minutes: 45 },
      { key: 'firefox:reddit', process: 'firefox', site: 'reddit', minutes: 15 },
    ])
  })

  it('honours the top parameter', () => {
    const sinks = timeSinks(
      [
        segment({ process: 'chrome', title: 'youtube', start: '2026-11-26T10:00:00+01:00', end: '2026-11-26T10:30:00+01:00' }),
        segment({ process: 'spotify', title: 'music', start: '2026-11-26T10:30:00+01:00', end: '2026-11-26T11:00:00+01:00' }),
      ],
      [b()],
      '2026-11-26',
      1,
    )
    expect(sinks).toHaveLength(1)
    expect(sinks[0]!.key).toBe('chrome:youtube')
  })

  it('groups non-browser processes by process only', () => {
    const sinks = timeSinks(
      [segment({ process: 'Spotify.exe', title: 'youtube playlist' })],
      [b()],
      '2026-11-26',
    )
    expect(sinks).toEqual([{ key: 'spotify', process: 'spotify', minutes: 60 }])
  })

  it('excludes idle activity and matching on-plan activity', () => {
    expect(
      timeSinks(
        [
          segment({ process: 'chrome', title: 'youtube', idle: true }),
          segment({ process: 'SumatraPDF', title: 'paper.pdf' }),
        ],
        [b()],
        '2026-11-26',
      ),
    ).toEqual([])
  })

  it('ignores activity outside the planned block window', () => {
    expect(
      timeSinks(
        [segment({ process: 'chrome', title: 'twitch', start: '2026-11-26T11:01:00+01:00', end: '2026-11-26T11:30:00+01:00' })],
        [b()],
        '2026-11-26',
      ),
    ).toEqual([])
  })

  it('clips sink minutes to the block window', () => {
    expect(
      timeSinks(
        [segment({ process: 'chrome', title: 'instagram', start: '2026-11-26T09:45:00+01:00', end: '2026-11-26T10:15:00+01:00' })],
        [b()],
        '2026-11-26',
      )[0]!.minutes,
    ).toBe(15)
  })

  it('never double-counts overlapping blocks', () => {
    const overlapping = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H1', start: '2026-11-26T10:30:00+01:00', end: '2026-11-26T11:00:00+01:00' })
    expect(timeSinks([segment({ process: 'chrome', title: 'youtube' })], [b(), overlapping], '2026-11-26')[0]!.minutes).toBe(60)
  })

  it('matches site tokens only at token boundaries', () => {
    const sinks = timeSinks(
      [
        segment({ process: 'chrome', title: 'Fox.com news', start: '2026-11-26T10:00:00+01:00', end: '2026-11-26T10:10:00+01:00' }),
        segment({ process: 'chrome', title: 'Dropbox.com', start: '2026-11-26T10:10:00+01:00', end: '2026-11-26T10:20:00+01:00' }),
        segment({ process: 'chrome', title: 'x.com/home', start: '2026-11-26T10:20:00+01:00', end: '2026-11-26T10:30:00+01:00' }),
        segment({ process: 'chrome', title: 'Home / X.com', start: '2026-11-26T10:30:00+01:00', end: '2026-11-26T10:40:00+01:00' }),
      ],
      [b()],
      '2026-11-26',
      10,
    )
    expect(sinks).toEqual([
      { key: 'chrome', process: 'chrome', minutes: 20 },
      { key: 'chrome:x.com', process: 'chrome', site: 'x.com', minutes: 20 },
    ])
  })

  it('recognises all the known domain patterns', () => {
    const titles = ['youtube', 'instagram', 'reddit', 'netflix', 'twitch', 'x.com']
    const sinks = timeSinks(
      titles.map((title, i) =>
        segment({
          process: 'chrome',
          title,
          start: `2026-11-26T10:${String(i * 10).padStart(2, '0')}:00+01:00`,
          end: `2026-11-26T10:${String(i * 10 + 10).padStart(2, '0')}:00+01:00`,
        }),
      ),
      [b()],
      '2026-11-26',
      10,
    )
    // All groups have equal minutes, so ties are broken alphabetically by key.
    expect(sinks.map((s) => s.site).sort()).toEqual(['instagram', 'netflix', 'reddit', 'twitch', 'x.com', 'youtube'])
  })
})

describe('ritualMode (FR-AL-30)', () => {
  it('returns morning for a gap of one day', () => {
    expect(ritualMode('2026-11-25', '2026-11-26')).toEqual({ mode: 'morning', gapDays: 1 })
  })

  it('returns catch-up for a gap of exactly two days', () => {
    expect(ritualMode('2026-11-24', '2026-11-26')).toEqual({ mode: 'catch-up', gapDays: 2 })
  })

  it('returns catch-up for a long gap', () => {
    expect(ritualMode('2026-11-20', '2026-11-26').mode).toBe('catch-up')
  })

  it('treats a first run as morning with gap zero', () => {
    expect(ritualMode(null, '2026-11-26')).toEqual({ mode: 'morning', gapDays: 0 })
    expect(ritualMode(undefined, '2026-11-26')).toEqual({ mode: 'morning', gapDays: 0 })
  })

  it('counts calendar days across the DST change', () => {
    // Vienna springs forward on 2026-03-29; calendar gaps must not become 1.99 or 2.04 days.
    expect(ritualMode('2026-03-27', '2026-03-30')).toEqual({ mode: 'catch-up', gapDays: 3 })
    expect(ritualMode('2026-03-29', '2026-03-30')).toEqual({ mode: 'morning', gapDays: 1 })
  })

  it('accepts ISO date-times and uses their Vienna date', () => {
    // 23:30Z on 11-24 is already 00:30 on 11-25 in Vienna.
    expect(ritualMode('2026-11-24T23:30:00Z', '2026-11-26T23:00:00+01:00').gapDays).toBe(1)
  })

  it('does not go negative when the last ritual is in the future', () => {
    expect(ritualMode('2026-11-28', '2026-11-26')).toEqual({ mode: 'morning', gapDays: 0 })
  })
})

describe('consistency (FR-AL-34, BR-03)', () => {
  it('counts distinct dates only', () => {
    expect(
      consistency(
        ['2026-11-26', '2026-11-26', '2026-11-25T22:00:00+01:00', '2026-11-25T08:00:00+01:00'],
        '2026-11-26',
      ),
    ).toEqual({ kept: 2, windowDays: 14 })
  })

  it('includes today and the first day of the window, excludes older days', () => {
    expect(consistency(['2026-11-13', '2026-11-12', '2026-11-26'], '2026-11-26')).toEqual({ kept: 2, windowDays: 14 })
  })

  it('ignores future dates', () => {
    expect(consistency(['2026-11-27', '2026-12-01'], '2026-11-26')).toEqual({ kept: 0, windowDays: 14 })
  })

  it('respects a custom window length', () => {
    expect(consistency(['2026-11-20', '2026-11-13'], '2026-11-26', 7)).toEqual({ kept: 1, windowDays: 7 })
  })
})

describe('celebrationDue (FR-AL-34)', () => {
  const stats = { today: '2026-11-26', kept: 10, windowDays: 14, achievements: 1 }

  it('is deterministic for the same seed', () => {
    expect(celebrationDue(stats, 'day-2026-11-26')).toEqual(celebrationDue(stats, 'day-2026-11-26'))
  })

  it('gives different results for at least some different seeds', () => {
    const results = Array.from({ length: 30 }, (_, i) => celebrationDue(stats, `seed-${i}`).celebrate)
    expect(new Set(results).size).toBe(2)
  })

  it('never celebrates two days in a row', () => {
    expect(celebrationDue({ ...stats, lastCelebrationDate: '2026-11-25' }, 'a-seed').celebrate).toBe(false)
  })

  it('does not celebrate twice on the same day', () => {
    expect(celebrationDue({ ...stats, lastCelebrationDate: '2026-11-26' }, 'a-seed').celebrate).toBe(false)
  })

  it('can celebrate again after a one-day break', () => {
    expect(celebrationDue({ ...stats, lastCelebrationDate: '2026-11-24' }, 'fire').celebrate).toBe(true)
  })

  it('stays within ±5 % of the probability across 1000 seeds at the cap', () => {
    const high = { today: '2026-11-26', kept: 14, windowDays: 14, achievements: 10 }
    const celebrated = Array.from({ length: 1000 }, (_, i) => celebrationDue(high, `cap-${i}`).celebrate).filter(Boolean).length
    expect(celebrated / 1000).toBeGreaterThan(0.55)
    expect(celebrated / 1000).toBeLessThan(0.65)
  })

  it('rises with consistency and achievements', () => {
    const count = (s: typeof stats) =>
      Array.from({ length: 1000 }, (_, i) => celebrationDue(s, `rise-${i}`).celebrate).filter(Boolean).length
    expect(count({ ...stats, kept: 2, achievements: 0 })).toBeLessThan(count(stats))
    expect(count(stats)).toBeLessThan(count({ ...stats, achievements: 5 }))
  })

  it('returns a positive, neutral reason when celebrating', () => {
    const result = celebrationDue(stats, 'fire')
    expect(result.celebrate).toBe(true)
    expect(['goal progress', 'steady consistency', 'a small win']).toContain(result.reason)
  })
})

describe('catchUpSummary (FR-AL-32)', () => {
  const from = '2026-11-20'
  const to = '2026-11-26'
  const now = '2026-11-26T12:00:00+01:00'
  const a1 = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H1', goal: 'thesis', end: '2026-11-21T11:00:00+01:00' })
  const a2 = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H2', goal: 'thesis', end: '2026-11-22T11:00:00+01:00' })
  const b1 = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H3', goal: 'running', end: '2026-11-23T11:00:00+01:00' })
  const recurring = block({
    id: '01JDXK2V8M3QZ7R5T9WBN4C6H8',
    goal: 'thesis',
    start: '2026-11-03T10:00:00+01:00',
    end: '2026-11-03T11:00:00+01:00',
    recurrence: { freq: 'weekly', interval: 1, byWeekday: [2], exceptions: [] },
  })
  const occurrenceIds = ['2026-11-03', '2026-11-10', '2026-11-17', '2026-11-24'].map(
    (date) => `${recurring.id}@${date}`,
  )

  it('counts missed blocks per goal and splits relevant from the rest', () => {
    const summary = catchUpSummary([a1, a2, b1], () => 'none', from, to, now, ['thesis'])
    expect(summary.counts).toEqual({ thesis: 2, running: 1 })
    expect(summary.byGoal['thesis']).toEqual({ count: 2, ids: [a1.id, a2.id] })
    expect(summary.byGoal['running']).toEqual({ count: 1, ids: [b1.id] })
    expect(summary.relevantIds).toEqual([a1.id, a2.id])
    expect(summary.otherIds).toEqual([b1.id])
    expect(summary.total).toBe(3)
  })

  it('groups blocks without a goal under NO_GOAL as not relevant', () => {
    const plain = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H4' })
    const summary = catchUpSummary([plain], () => 'none', from, to, now, [])
    expect(summary.counts[NO_GOAL]).toBe(1)
    expect(summary.byGoal[NO_GOAL]).toEqual({ count: 1, ids: [plain.id] })
    expect(summary.relevantIds).toEqual([])
    expect(summary.otherIds).toEqual([plain.id])
  })

  it('excludes blocks outside the range and blocks with evidence', () => {
    const old = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H5', goal: 'thesis', end: '2026-11-19T11:00:00+01:00' })
    const future = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H6', goal: 'thesis', start: '2026-11-27T10:00:00+01:00', end: '2026-11-27T11:00:00+01:00' })
    const done = block({ id: '01JDXK2V8M3QZ7R5T9WBN4C6H7', goal: 'thesis', end: '2026-11-24T11:00:00+01:00' })
    const summary = catchUpSummary([old, future, done], (b) => (b.id === done.id ? 'partly' : 'none'), from, to, now, ['thesis'])
    expect(summary.total).toBe(0)
    expect(summary.counts).toEqual({})
  })

  it('excludes an occurrence that has not ended by now', () => {
    const evening = block({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6H9',
      goal: 'thesis',
      start: '2026-11-26T18:00:00+01:00',
      end: '2026-11-26T19:00:00+01:00',
    })
    const summary = catchUpSummary([evening], () => 'none', to, to, now, ['thesis'])
    expect(summary.total).toBe(0)
    expect(summary.counts).toEqual({})
    expect(summary.relevantIds).toEqual([])
  })

  it('counts each occurrence of a recurring block with concrete ids in byGoal', () => {
    const summary = catchUpSummary([recurring], () => 'none', '2026-11-03', to, now, ['thesis'])
    expect(summary.counts['thesis']).toBe(4) // 2026-11-03, -10, -17, -24
    expect(summary.byGoal['thesis']).toEqual({ count: 4, ids: occurrenceIds })
    expect(summary.relevantIds).toEqual(occurrenceIds)
    expect(summary.otherIds).toEqual([])
  })

  it('counts occurrences but deduplicates repeated ids in byGoal', () => {
    const summary = catchUpSummary([recurring, recurring], () => 'none', '2026-11-03', to, now, ['thesis'])
    expect(summary.total).toBe(8)
    expect(summary.byGoal['thesis']!.count).toBe(8)
    expect(summary.byGoal['thesis']!.ids).toEqual(occurrenceIds)
    expect(summary.relevantIds).toEqual(occurrenceIds)
  })

  it('uses a materialised instance instead of the virtual occurrence', () => {
    const instance = block({
      id: '01JDXK2V8M3QZ7R5T9WBN4C6J1',
      seriesId: recurring.id,
      goal: 'thesis',
      start: '2026-11-24T10:00:00+01:00',
      end: '2026-11-24T11:00:00+01:00',
      status: 'done',
    })
    const summary = catchUpSummary([recurring, instance], () => 'none', '2026-11-03', to, now, ['thesis'])
    expect(summary.counts['thesis']).toBe(3)
    expect(summary.byGoal['thesis']!.ids).toEqual(occurrenceIds.slice(0, 3))
    expect(summary.byGoal['thesis']!.ids).not.toContain(`${recurring.id}@2026-11-24`)
  })

  it('supports map-based status lookups', () => {
    const summary = catchUpSummary([a1, b1], new Map([[a1.id, 'done' as const]]), from, to, now, ['thesis', 'running'])
    expect(summary.counts).toEqual({ running: 1 })
    expect(summary.relevantIds).toEqual([b1.id])
  })
})

describe('EvidenceRules type', () => {
  it('can be provided as a full caller-defined rule set', () => {
    const rules: EvidenceRules = makeEvidenceRules(['Steam'])
    expect(rules.game.titleIncludes).toEqual([])
    expect(onPlanMinutes(block({ kind: 'game' }), [segment({ process: 'steam.exe' })], rules)).toBe(60)
  })
})
