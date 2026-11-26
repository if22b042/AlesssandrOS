import { describe, expect, it } from 'vitest'
import { commandActionSchema } from '../../../src/shared/command'
import { COMMAND_EXAMPLES, commandPrompt, parseModelOutput } from '../../../src/main/ai/prompts/command'

/** Thursday 2026-11-26, 10:00 Vienna. */
const NOW = '2026-11-26T10:00:00+01:00'
const parse = (text: string, now = NOW) => parseModelOutput(text, now)

describe('commandPrompt', () => {
  it('contains today, the actions, the user text and 8-12 examples', () => {
    const prompt = commandPrompt('  run tomorrow  ', NOW)
    expect(prompt).toContain('Thursday 2026-11-26')
    expect(prompt).toContain('10:00')
    for (const action of ['create-block', 'create-milestone', 'create-recurring', 'add-thought', 'add-todo', 'open', 'add-to-umberto', 'log-workout', 'search', 'unknown']) {
      expect(prompt).toContain(action)
    }
    expect(COMMAND_EXAMPLES.length).toBeGreaterThanOrEqual(8)
    expect(COMMAND_EXAMPLES.length).toBeLessThanOrEqual(12)
    expect(prompt.trimEnd().endsWith('Input: run tomorrow\nOutput:')).toBe(true)
  })

  it('has English, German and Italian examples', () => {
    const inputs = COMMAND_EXAMPLES.map((e) => e.input).join('\n')
    expect(inputs).toMatch(/Abgabe|jeden/)
    expect(inputs).toMatch(/apri|domani/)
    expect(inputs).toMatch(/tomorrow|dentist/)
  })

  it('every example answer parses to its own action (the examples teach valid output)', () => {
    for (const example of COMMAND_EXAMPLES) {
      const result = parse(JSON.stringify(example.output))
      expect(result.action, example.input).toBe(example.output.action)
    }
  })
})

describe('parseModelOutput: extraction', () => {
  it('plain JSON', () => {
    expect(parse('{"action":"search","query":"exam","confidence":0.9}')).toEqual({
      action: 'search',
      query: 'exam',
      confidence: 0.9,
      needsConfirmation: false,
    })
  })
  it('code fences and chatter', () => {
    const text = 'Sure! Here you go:\n```json\n{"action":"open","target":"Moodle","confidence":0.95}\n```\nHope that helps.'
    expect(parse(text)).toMatchObject({ action: 'open', target: 'Moodle' })
  })
  it('think blocks, including braces inside them', () => {
    const text = '<think>The user wants {"action":"search"} maybe... no, open.</think>\n{"action":"open","target":"Carmine","confidence":0.9}'
    expect(parse(text)).toMatchObject({ action: 'open', target: 'Carmine' })
  })
  it('an unfinished think block yields unknown', () => {
    expect(parse('<think>hmm {"action":"open","target":"x","confidence":1}')).toMatchObject({ action: 'unknown' })
  })
  it('braces and escaped quotes inside strings', () => {
    const text = '{"action":"add-thought","text":"a } brace and \\"quotes\\" {","confidence":0.9}'
    expect(parse(text)).toMatchObject({ action: 'add-thought', text: 'a } brace and "quotes" {' })
  })
  it('skips a non-JSON brace and finds the real object', () => {
    expect(parse('{not json} {"action":"search","query":"x","confidence":0.9}')).toMatchObject({ action: 'search' })
  })
})

describe('parseModelOutput: invalid output', () => {
  const unknown = { action: 'unknown', confidence: 0, needsConfirmation: true }
  it.each([
    ['empty', ''],
    ['prose', 'I think you want to open Moodle.'],
    ['broken JSON', '{"action":"open","target":'],
    ['array', '[1,2,3]'],
    ['unknown action name', '{"action":"launch-rocket","confidence":0.99}'],
    ['missing title', '{"action":"create-block","start":"tomorrow 07:00","confidence":0.9}'],
    ['empty text', '{"action":"add-thought","text":"  ","confidence":0.9}'],
    ['bad recurring unit', '{"action":"create-recurring","title":"x","every":{"n":2,"unit":"months"},"confidence":0.9}'],
    ['zero interval', '{"action":"create-recurring","title":"x","every":{"n":0,"unit":"days"},"confidence":0.9}'],
    ['bad sport', '{"action":"log-workout","sport":"swimming","confidence":0.9}'],
    ['block without a usable time', '{"action":"create-block","title":"x","start":"tomorrow","confidence":0.9}'],
    ['block with garbage start', '{"action":"create-block","title":"x","start":"whenever","confidence":0.9}'],
    ['end 25:00', '{"action":"create-block","title":"x","start":"tomorrow 09:00","end":"25:00","confidence":0.9}'],
    ['end 99:99', '{"action":"create-block","title":"x","start":"tomorrow 09:00","end":"99:99","confidence":0.9}'],
    ['start hour 25', '{"action":"create-block","title":"x","start":"2026-12-01T25:00","confidence":0.9}'],
    ['start minute 60', '{"action":"create-block","title":"x","start":"2026-12-01T07:60","confidence":0.9}'],
    ['start 07:60 phrase', '{"action":"create-block","title":"x","start":"tomorrow 07:60","confidence":0.9}'],
    ['Feb 30', '{"action":"create-block","title":"x","start":"2026-02-30T07:00","confidence":0.9}'],
    ['Feb 31 with space', '{"action":"create-block","title":"x","start":"2026-02-31 07:00","confidence":0.9}'],
    ['Feb 30 with offset', '{"action":"create-block","title":"x","start":"2026-02-30T07:00:00+01:00","confidence":0.9}'],
    ['milestone Feb 30', '{"action":"create-milestone","title":"x","date":"2026-02-30","confidence":0.9}'],
    ['milestone time 25:00', '{"action":"create-milestone","title":"x","date":"2026-12-01","time":"25:00","confidence":0.9}'],
    ['end before start', '{"action":"create-block","title":"x","start":"tomorrow 09:00","end":"tomorrow 08:00","confidence":0.9}'],
    ['milestone with garbage date', '{"action":"create-milestone","title":"x","date":"soon","confidence":0.9}'],
  ])('%s -> unknown with confirmation', (_name, text) => {
    expect(parse(text)).toEqual(unknown)
  })
})

describe('parseModelOutput: date resolution', () => {
  it('resolves phrases to ISO with the Vienna offset', () => {
    expect(parse('{"action":"create-block","title":"Run","start":"tomorrow 07:00","end":"tomorrow 08:00","kind":"training","confidence":0.9}')).toMatchObject({
      start: '2026-11-27T07:00:00+01:00',
      end: '2026-11-27T08:00:00+01:00',
      kind: 'training',
    })
  })
  it('an end given as a bare time means the same day as the start', () => {
    expect(parse('{"action":"create-block","title":"Dentist","start":"27.11. 14:30","end":"15:15","confidence":0.9}')).toMatchObject({
      start: '2026-11-27T14:30:00+01:00',
      end: '2026-11-27T15:15:00+01:00',
    })
  })
  it('accepts local ISO and ISO with offset', () => {
    expect(parse('{"action":"create-block","title":"x","start":"2026-12-01T07:00","confidence":0.9}')).toMatchObject({ start: '2026-12-01T07:00:00+01:00' })
    expect(parse('{"action":"create-block","title":"x","start":"2026-07-01 07:00","confidence":0.9}')).toMatchObject({ start: '2026-07-01T07:00:00+02:00' })
    expect(parse('{"action":"create-block","title":"x","start":"2026-12-01T07:00:00+01:00","confidence":0.9}')).toMatchObject({ start: '2026-12-01T07:00:00+01:00' })
  })
  it('German and Italian phrases', () => {
    expect(parse('{"action":"create-block","title":"x","start":"morgen um 7","confidence":0.9}')).toMatchObject({ start: '2026-11-27T07:00:00+01:00' })
    expect(parse('{"action":"create-block","title":"x","start":"lunedì alle 18:30","confidence":0.9}')).toMatchObject({ start: '2026-11-30T18:30:00+01:00' })
  })
  it('uses the offset of the target day across DST', () => {
    const result = parse('{"action":"create-block","title":"x","start":"tomorrow 07:00","confidence":0.9}', '2026-03-28T20:00:00+01:00')
    expect(result).toMatchObject({ start: '2026-03-29T07:00:00+02:00' })
  })
  it('milestone dates and times', () => {
    expect(parse('{"action":"create-milestone","title":"Exam","date":"15.12.","time":"9:30","confidence":0.9}')).toMatchObject({ date: '2026-12-15', time: '09:30' })
    expect(parse('{"action":"create-milestone","title":"Exam","date":"2026-12-15","time":null,"confidence":0.9}')).not.toHaveProperty('time')
  })
  it('a date that rolled into next year needs confirmation, even for open-like confidence', () => {
    const rolled = parse('{"action":"create-milestone","title":"Exam","date":"25.11.","confidence":0.99}')
    expect(rolled).toMatchObject({ date: '2027-11-25', needsConfirmation: true })
  })
  it('never throws on arbitrary garbage', () => {
    for (const text of ['{"action":"create-block","title":"x","start":{"a":1}}', '{"action":"create-block","title":"x","start":"tomorrow 07:00","end":5}', '{"action":null}', '{']) {
      expect(() => parse(text), text).not.toThrow()
    }
  })
  it('null end is dropped', () => {
    expect(parse('{"action":"create-block","title":"x","start":"tomorrow 07:00","end":null,"confidence":0.9}')).not.toHaveProperty('end')
  })
})

describe('parseModelOutput: confirmation rules (FR-AL-42)', () => {
  it('only open and search run directly, and only when confident', () => {
    expect(parse('{"action":"open","target":"x","confidence":0.95}').needsConfirmation).toBe(false)
    expect(parse('{"action":"search","query":"x","confidence":0.8}').needsConfirmation).toBe(false)
    expect(parse('{"action":"open","target":"x","confidence":0.79}').needsConfirmation).toBe(true)
    expect(parse('{"action":"search","query":"x"}').needsConfirmation).toBe(true)
  })
  it('everything else needs confirmation, even at confidence 1', () => {
    const samples = [
      '{"action":"create-block","title":"x","start":"tomorrow 07:00","confidence":1}',
      '{"action":"create-milestone","title":"x","date":"tomorrow","confidence":1}',
      '{"action":"create-recurring","title":"x","every":{"n":1,"unit":"days"},"confidence":1}',
      '{"action":"add-thought","text":"x","confidence":1}',
      '{"action":"add-todo","project":"p","text":"x","confidence":1}',
      '{"action":"add-to-umberto","text":"x","confidence":1}',
      '{"action":"log-workout","sport":"running","splits":[{"distanceKm":5,"durationSec":1500}],"confidence":1}',
    ]
    for (const text of samples) expect(parse(text).needsConfirmation, text).toBe(true)
  })
  it('the model can ask for confirmation but not waive it', () => {
    expect(parse('{"action":"open","target":"x","confidence":0.99,"needsConfirmation":true}').needsConfirmation).toBe(true)
    expect(parse('{"action":"add-thought","text":"x","confidence":0.99,"needsConfirmation":false}').needsConfirmation).toBe(true)
  })
  it('missing or out-of-range confidence falls back to 0.5', () => {
    expect(parse('{"action":"open","target":"x"}').confidence).toBe(0.5)
    expect(parse('{"action":"open","target":"x","confidence":7}').confidence).toBe(0.5)
    expect(parse('{"action":"open","target":"x","confidence":"high"}').confidence).toBe(0.5)
  })
  it('output always validates against the schema', () => {
    const result = parse('{"action":"log-workout","sport":"lifting","sets":[{"exercise":"Squat","reps":5,"weightKg":100,"rpe":8}],"confidence":0.9}')
    expect(commandActionSchema.safeParse(result).success).toBe(true)
  })
})
