import { describe, expect, it } from 'vitest'
import { NUDGE_DEFAULTS, type NudgeSettings } from '../../../src/shared/tito'
import {
  dismissNudge,
  initialNudgeState,
  isCheckable,
  isOnPlan,
  nudgeMessage,
  snoozeBlock,
  stepNudge,
  type NudgeInput,
  type NudgeState,
} from '../../../src/main/tito-insights/nudge'

const MIN = 60_000
const T0 = Date.parse('2026-03-10T09:00:00Z')
const study = { id: 'b1', title: 'Analysis 2', kind: 'study' }

function activity(process: string, title: string, at: number, idle = false) {
  return { process, title, idle, start: new Date(at - 30_000).toISOString(), end: new Date(at).toISOString() }
}

function input(at: number, over: Partial<NudgeInput> = {}): NudgeInput {
  return { now: at, block: study, current: activity('chrome', 'Cats - YouTube', at), gameRunning: false, otherFullscreen: false, settings: NUDGE_DEFAULTS, ...over }
}

/** Runs one tick per minute from T0 and returns the actions. */
function run(minutes: number, over: (at: number) => Partial<NudgeInput> = () => ({}), from: NudgeState = initialNudgeState()): { actions: string[]; state: NudgeState } {
  let state = from
  const actions: string[] = []
  for (let i = 0; i <= minutes; i++) {
    const r = stepNudge(state, input(T0 + i * MIN, over(T0 + i * MIN)))
    state = r.state
    actions.push(r.step.action)
  }
  return { actions, state }
}

describe('isOnPlan', () => {
  it('uses the block kind rule: study allows PDF readers and moodle titles', () => {
    expect(isOnPlan(study, { process: 'AcroRd32.exe', title: 'notes' }, {})).toBe(true)
    expect(isOnPlan(study, { process: 'chrome', title: 'Course - Moodle' }, {})).toBe(true)
    expect(isOnPlan(study, { process: 'chrome', title: 'Cats - YouTube' }, {})).toBe(false)
  })
  it('adds the user allowed list: process, site or title fragment', () => {
    const allowed = { study: ['spotify', 'youtube', 'lofi'] }
    expect(isOnPlan(study, { process: 'Spotify.exe', title: '' }, allowed)).toBe(true)
    expect(isOnPlan(study, { process: 'chrome', title: 'Cats - YouTube' }, allowed)).toBe(true)
    expect(isOnPlan(study, { process: 'vlc', title: 'lofi beats' }, allowed)).toBe(true)
    expect(isOnPlan(study, { process: 'chrome', title: 'Cats - Reddit' }, allowed)).toBe(false)
  })
  it('never treats AlessandrOS or the shell as off plan', () => {
    expect(isOnPlan(study, { process: 'AlessandrOS', title: 'x' }, {})).toBe(true)
    expect(isOnPlan(study, { process: 'explorer', title: '' }, {})).toBe(true)
  })
})

describe('isCheckable', () => {
  it('checks kinds with rules or an allowed list, never games, never bare lectures', () => {
    expect(isCheckable(study, {})).toBe(true)
    expect(isCheckable({ ...study, kind: 'project' }, {})).toBe(true)
    expect(isCheckable({ ...study, kind: 'lecture' }, {})).toBe(false)
    expect(isCheckable({ ...study, kind: 'lecture' }, { lecture: ['zoom'] })).toBe(true)
    expect(isCheckable({ ...study, kind: 'game' }, { game: ['steam'] })).toBe(false)
  })
})

describe('stepNudge thresholds', () => {
  it('notifies after 5 minutes off-plan, then goes full-screen 10 minutes later, once each', () => {
    const { actions } = run(25)
    expect(actions.indexOf('notify')).toBe(5)
    expect(actions.indexOf('fullscreen')).toBe(15)
    expect(actions.filter((a) => a === 'notify')).toHaveLength(1)
    expect(actions.filter((a) => a === 'fullscreen')).toHaveLength(1)
  })
  it('honours custom thresholds', () => {
    const settings: NudgeSettings = { ...NUDGE_DEFAULTS, notifyAfterMin: 2, fullscreenAfterMin: 3 }
    const { actions } = run(8, () => ({ settings }))
    expect(actions.indexOf('notify')).toBe(2)
    expect(actions.indexOf('fullscreen')).toBe(5)
  })
  it('reports the off-plan minutes and a readable message', () => {
    let state = initialNudgeState()
    let last: ReturnType<typeof stepNudge>['step'] = { action: 'none' }
    for (let i = 0; i <= 5; i++) {
      const r = stepNudge(state, input(T0 + i * MIN))
      state = r.state
      last = r.step
    }
    expect(last).toEqual({ action: 'notify', offPlanMinutes: 5 })
    expect(nudgeMessage(study, { process: 'chrome', title: 'Cats - YouTube' }, 5)).toEqual({
      title: 'Study block: Analysis 2',
      body: 'You have been on YouTube for 5 min.',
    })
  })
  it('resets when the person returns to on-plan work', () => {
    const { actions } = run(14, (at) => (at - T0 === 3 * MIN ? { current: activity('AcroRd32', 'a.pdf', at) } : {}))
    expect(actions.indexOf('notify')).toBe(9) // off-plan again from minute 4, the clock restarts there
  })
  it('does not count idle time or a stale sample', () => {
    expect(run(10, (at) => ({ current: activity('chrome', 'Cats - YouTube', at, true) })).actions.every((a) => a === 'none')).toBe(true)
    expect(run(10, (at) => ({ current: activity('chrome', 'Cats - YouTube', at - 10 * MIN) })).actions.every((a) => a === 'none')).toBe(true)
  })
  it('restarts for a new block', () => {
    const first = run(4)
    const r = stepNudge(first.state, input(T0 + 5 * MIN, { block: { ...study, id: 'b2' } }))
    expect(r.step.action).toBe('none')
    expect(r.state.offPlanSince).toBe(T0 + 5 * MIN)
  })
})

describe('stepNudge suppressions (FR-TIT-08, BR-08)', () => {
  const quiet = (over: (at: number) => Partial<NudgeInput>): boolean => run(30, over).actions.every((a) => a === 'none')

  it('never nudges when no block is active', () => expect(quiet(() => ({ block: null }))).toBe(true))
  it('never nudges during a game block', () => expect(quiet(() => ({ block: { id: 'g', title: 'FakeGame', kind: 'game' } }))).toBe(true))
  it('never nudges while a game process runs', () => expect(quiet(() => ({ gameRunning: true }))).toBe(true))
  it('never nudges over another full-screen app', () => expect(quiet(() => ({ otherFullscreen: true }))).toBe(true))
  it('never nudges when switched off', () => expect(quiet(() => ({ settings: { ...NUDGE_DEFAULTS, enabled: false } }))).toBe(true))
  it('never nudges for a kind that cannot be checked', () => expect(quiet(() => ({ block: { id: 'l', title: 'Lecture', kind: 'lecture' } }))).toBe(true))

  it('does not count time under a suppression towards the next nudge', () => {
    // a full-screen app for the first 9 minutes (ticks 0..8), then the desktop: the clock starts at minute 9
    const { actions } = run(20, (at) => (at - T0 < 9 * MIN ? { otherFullscreen: true } : {}))
    expect(actions.indexOf('notify')).toBe(14)
  })

  it('snoozes for the block only', () => {
    const snoozed = snoozeBlock(initialNudgeState(), 'b1')
    expect(run(30, () => ({}), snoozed).actions.every((a) => a === 'none')).toBe(true)
    const other = stepNudge(snoozed, input(T0, { block: { ...study, id: 'b2' } }))
    expect(other.state.offPlanSince).toBe(T0)
  })

  it('"Back to it" restarts the clock; the escalation can follow again', () => {
    const before = run(15)
    expect(before.actions[15]).toBe('fullscreen')
    const after = dismissNudge(before.state)
    expect(after).toMatchObject({ offPlanSince: null, notifiedAt: null, fullscreenShown: false })
    let state = after
    const actions: string[] = []
    for (let i = 16; i <= 23; i++) {
      const r = stepNudge(state, input(T0 + i * MIN))
      state = r.state
      actions.push(r.step.action)
    }
    expect(actions.indexOf('notify')).toBe(5) // five minutes after the first tick that is off-plan again
  })
})
