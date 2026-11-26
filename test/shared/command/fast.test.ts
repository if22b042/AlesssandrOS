import { describe, expect, it } from 'vitest'
import { commandActionSchema } from '../../../src/shared/command'
import { fastParse } from '../../../src/shared/command/fast'
import { entryMatches, type EvalSet } from '../../../src/shared/command/evalMatch'
import evalSet from './eval-set.json'

/** Thursday 2026-11-26, 10:00 Vienna. */
const NOW = '2026-11-26T10:00:00+01:00'
const p = (text: string) => fastParse(text, NOW)

describe('fastParse: simple prefixes', () => {
  it('thoughts in three languages', () => {
    expect(p('thought: sleep earlier')).toMatchObject({ action: 'add-thought', text: 'sleep earlier' })
    expect(p('Gedanke: mehr Pausen')).toMatchObject({ action: 'add-thought', text: 'mehr Pausen' })
    expect(p('pensiero: meno caffe')).toMatchObject({ action: 'add-thought', text: 'meno caffe' })
  })
  it('open executes directly', () => {
    expect(p('open Moodle')).toMatchObject({ action: 'open', target: 'Moodle', needsConfirmation: false })
    expect(p('öffne Carmine')).toMatchObject({ action: 'open', target: 'Carmine' })
    expect(p('apri Umberto')).toMatchObject({ action: 'open', target: 'Umberto' })
  })
  it('search executes directly', () => {
    expect(p('search exam dates')).toMatchObject({ action: 'search', query: 'exam dates', needsConfirmation: false })
    expect(p('cerca appunti')).toMatchObject({ action: 'search', query: 'appunti' })
    expect(p('suche nach Skript')).toMatchObject({ action: 'search', query: 'Skript' })
  })
  it('todo <Project>: text', () => {
    expect(p('todo Carmine: add rest timer')).toMatchObject({
      action: 'add-todo',
      project: 'Carmine',
      text: 'add rest timer',
      needsConfirmation: false, // explicit syntax runs directly (with undo)
    })
  })
})

describe('fastParse: workouts', () => {
  it('lifting sets x reps weight [RPE]', () => {
    const bench = p('bench 5x5 80')
    expect(bench).toMatchObject({ action: 'log-workout', sport: 'lifting' })
    expect(bench && 'sets' in bench && bench.sets).toEqual(Array.from({ length: 5 }, () => ({ exercise: 'bench', reps: 5, weightKg: 80 })))
    const squat = p('squat 3x8 100kg @8')
    expect(squat && 'sets' in squat && squat.sets?.[2]).toEqual({ exercise: 'squat', reps: 8, weightKg: 100, rpe: 8 })
    const decimal = p('ohp 2x6 42,5 @7.5')
    expect(decimal && 'sets' in decimal && decimal.sets?.[0]).toEqual({ exercise: 'ohp', reps: 6, weightKg: 42.5, rpe: 7.5 })
  })
  it('running intervals and single efforts', () => {
    const intervals = p('run 5x1km 4:30')
    expect(intervals && 'splits' in intervals && intervals.splits).toEqual(
      Array.from({ length: 5 }, () => ({ distanceKm: 1, durationSec: 270, kind: 'work' })),
    )
    const tenK = p('run 10k 52:30')
    expect(tenK && 'splits' in tenK && tenK.splits).toEqual([{ distanceKm: 10, durationSec: 3150, kind: 'steady' }])
    const long = p('run 21km 1:45:00')
    expect(long && 'splits' in long && long.splits?.[0]?.durationSec).toBe(6300)
  })
  it('refuses implausible workout numbers', () => {
    expect(p('bench 5x5 900')).toBeNull()
    expect(p('squat 3x8 100 @11')).toBeNull()
    expect(p('run 10k 7:00')).toBeNull()
  })
})

describe('fastParse: review fixes', () => {
  it('rejects minutes or seconds above 59 in run times', () => {
    expect(p('run 10k 99:99')).toBeNull()
    expect(p('run 5x1km 4:75')).toBeNull()
  })
  it('strips articles and project words from open targets', () => {
    for (const text of ['apri il progetto Oracolo', 'open the project Oracolo', 'öffne das Projekt Oracolo', 'open the Oracolo project']) {
      expect(p(text), text).toMatchObject({ action: 'open', target: 'Oracolo' })
    }
    expect(p('open project')).toMatchObject({ action: 'open', target: 'project' })
  })
  it('open with a date is not turned into a block', () => {
    expect(p('open the dentist tomorrow 9:00')).toBeNull()
    expect(p('apri dentista domani 9:00')).toBeNull()
  })
  it('a date rolled into next year must be confirmed', () => {
    expect(p('dentist 25.11. 9:00')).toMatchObject({ start: '2027-11-25T09:00:00+01:00', needsConfirmation: true })
    expect(p('dentist 27.11. 9:00')).toMatchObject({ needsConfirmation: false })
  })
  it('27.11 and 7.30 forms', () => {
    expect(p('dentist 27.11 14:30')).toMatchObject({ start: '2026-11-27T14:30:00+01:00' })
    expect(p('dentist tomorrow 7h30')).toMatchObject({ start: '2026-11-27T07:30:00+01:00' })
  })
})

describe('fastParse: title + date phrase', () => {
  it('builds a block with Vienna offsets', () => {
    expect(p('run 6 km tomorrow 7:00')).toMatchObject({
      action: 'create-block',
      title: 'run 6 km',
      start: '2026-11-27T07:00:00+01:00',
      kind: 'training',
      needsConfirmation: false, // explicit syntax runs directly (with undo)
    })
    expect(p('dentist 27.11. 14:30-15:15')).toMatchObject({
      title: 'dentist',
      start: '2026-11-27T14:30:00+01:00',
      end: '2026-11-27T15:15:00+01:00',
      kind: 'appointment',
    })
  })
  it('uses the summer offset in summer', () => {
    expect(fastParse('dentist tomorrow 9:00', '2026-07-01T10:00:00+02:00')).toMatchObject({ start: '2026-07-02T09:00:00+02:00' })
  })
  it('handles DE and IT phrasing', () => {
    expect(p('Zahnarzt morgen um 9')).toMatchObject({ title: 'Zahnarzt', start: '2026-11-27T09:00:00+01:00' })
    expect(p('dentista domani alle 15:30')).toMatchObject({ title: 'dentista', start: '2026-11-27T15:30:00+01:00' })
  })
})

describe('fastParse: hands over to the model (null)', () => {
  it.each([
    'call mum about the run tomorrow maybe',
    'remind me to call the bank tomorrow 9:00',
    'run every monday 7:00',
    'jeden Montag 7:00 laufen',
    'dentist friday',
    'meeting 7:00',
    'tomorrow 7:00 run',
    'dentist 27.11. 15:15-14:30',
    'open the door and the window and the other door',
    'open gym tomorrow 7:00 maybe',
    'bench press',
    'hello there',
    'thought:',
    'todo buy milk',
    'todo: buy milk',
    'open',
    '',
    '   ',
  ])('%j', (text) => {
    expect(p(text)).toBeNull()
  })
})

describe('fastParse: contract', () => {
  it('every answer has confidence >= 0.9 and validates against the schema', () => {
    const samples = [
      'thought: x',
      'open Moodle',
      'search x',
      'todo A: b',
      'bench 3x5 60',
      'run 10k 50:00',
      'dentist tomorrow 9:00',
    ]
    for (const text of samples) {
      const action = p(text)
      expect(action, text).not.toBeNull()
      expect(action?.confidence).toBeGreaterThanOrEqual(0.9)
      expect(commandActionSchema.safeParse(action).success, text).toBe(true)
    }
  })
})

describe('eval set', () => {
  const set = evalSet as unknown as EvalSet

  it('has at least 60 synthetic commands with a mix of ambiguous ones', () => {
    expect(set.entries.length).toBeGreaterThanOrEqual(60)
    expect(set.entries.filter((e) => e.ambiguous).length).toBeGreaterThanOrEqual(8)
  })

  it('every entry the fast parser claims matches its expectation', () => {
    let claimed = 0
    for (const entry of set.entries) {
      const action = fastParse(entry.text, set.now)
      if (action === null) continue
      claimed++
      expect(commandActionSchema.safeParse(action).success, entry.text).toBe(true)
      expect(entryMatches(entry, action), `${entry.text} -> ${JSON.stringify(action)}`).toBe(true)
    }
    expect(claimed).toBeGreaterThanOrEqual(30)
  })
})
