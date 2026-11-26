import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyCisImport, importCisFile, planCisImport, type CisBlock } from '../../../src/main/calendar/cisImport'
import { parseIcs, type IcsEvent } from '../../../src/main/calendar/ics'
import { createDataStore, type FileDataStore } from '../../../src/main/data/FileDataStore'

const NOW = '2026-11-26T10:00:00+01:00'
const START = '2026-12-01T10:00:00+01:00'
const END = '2026-12-01T11:00:00+01:00'
const meta = {
  id: '01JDXK2V8M3QZ7R5T9WBN4C001',
  created: '2026-11-01T10:00:00+01:00',
  updated: '2026-11-01T10:00:00+01:00',
  device: 'test-pc',
}
const uidOf = (n: number): string => `01JDXK2V8M3QZ7R5T9WBN4C${String(n).padStart(3, '0')}`
const emptyPlan = { create: [], update: [], cancel: [], conflicts: [], skipped: 0 }

function block(overrides: Partial<CisBlock> = {}): CisBlock {
  return {
    ...meta,
    type: 'block',
    title: 'Algorithms',
    start: START,
    end: END,
    kind: 'lecture',
    outdoor: false,
    source: 'cis',
    status: 'planned',
    cisUid: 'lecture-1',
    cisTitle: 'Algorithms',
    cisLocation: '',
    cisStart: START,
    cisEnd: END,
    ...overrides,
  }
}

function event(overrides: Partial<IcsEvent> = {}): IcsEvent {
  return {
    uid: 'lecture-1',
    summary: 'Algorithms',
    start: START,
    end: END,
    categories: [],
    ...overrides,
  }
}

/** Every plan update carries the last values CIS sent, even when only one field changed. */
function baselines(of: IcsEvent = event()) {
  return {
    cisTitle: of.summary || '(untitled lecture)',
    cisLocation: of.location ?? '',
    cisStart: of.start,
    cisEnd: of.end,
  }
}

function icsText(lines: string[]): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Synthetic//EN',
    'BEGIN:VEVENT',
    ...lines,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}

describe('planCisImport (FR-ORA-21)', () => {
  it('does nothing when the timetable is unchanged', () => {
    expect(planCisImport([event()], [block()], NOW)).toEqual(emptyPlan)
  })

  it('creates a new lecture with CIS fields and baselines', () => {
    const plan = planCisImport([event({ summary: 'Analysis', location: 'Room 2' })], [], NOW)
    expect(plan.create).toHaveLength(1)
    expect(plan.create[0]).toMatchObject({
      type: 'block',
      title: 'Analysis',
      location: 'Room 2',
      kind: 'lecture',
      source: 'cis',
      status: 'planned',
      outdoor: false,
      cisUid: 'lecture-1',
      cisTitle: 'Analysis',
      cisLocation: 'Room 2',
      cisStart: START,
      cisEnd: END,
      created: NOW,
      updated: NOW,
    })
    expect(plan.create[0]?.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    expect(plan.update).toEqual([])
  })

  it('updates a moved lecture and stores the new CIS baseline', () => {
    const moved = event({
      start: '2026-12-01T14:00:00+01:00',
      end: '2026-12-01T15:00:00+01:00',
    })
    const plan = planCisImport([moved], [block()], NOW)
    expect(plan.update).toEqual([
      {
        id: meta.id,
        patch: { start: moved.start, end: moved.end, ...baselines(moved) },
      },
    ])
    expect(plan.cancel).toEqual([])
  })

  it('updates a renamed lecture', () => {
    const renamed = event({ summary: 'Analysis' })
    const plan = planCisImport([renamed], [block()], NOW)
    expect(plan.update).toEqual([{ id: meta.id, patch: { title: 'Analysis', ...baselines(renamed) } }])
  })

  it('updates a changed location', () => {
    const moved = event({ location: 'Online' })
    const plan = planCisImport([moved], [block()], NOW)
    expect(plan.update).toEqual([{ id: meta.id, patch: { location: 'Online', ...baselines(moved) } }])
  })

  it('cancels a future lecture missing from the new file', () => {
    const plan = planCisImport([], [block()], NOW)
    expect(plan.cancel).toEqual([meta.id])
    expect(plan.create).toEqual([])
  })

  it('leaves a past lecture missing from the new file untouched', () => {
    const past = block({
      id: uidOf(2),
      cisUid: 'old-lecture',
      start: '2026-10-01T10:00:00+02:00',
      end: '2026-10-01T11:00:00+02:00',
    })
    expect(planCisImport([], [past], NOW)).toEqual(emptyPlan)
  })

  it('cancels a STATUS:CANCELLED event instead of creating it', () => {
    const plan = planCisImport([event({ status: 'CANCELLED' })], [block()], NOW)
    expect(plan.cancel).toEqual([meta.id])
    expect(plan.create).toEqual([])
    expect(plan.update).toEqual([])
  })

  it('does not create a cancelled event that was never imported', () => {
    const plan = planCisImport([event({ status: 'CANCELLED' })], [], NOW)
    expect(plan.create).toEqual([])
    expect(plan.cancel).toEqual([])
  })

  it('restores a cancelled lecture when its uid reappears', () => {
    const cancelled = block({ status: 'cancelled' })
    const plan = planCisImport([event()], [cancelled], NOW)
    expect(plan.update).toEqual([{ id: meta.id, patch: { status: 'planned', ...baselines() } }])
    expect(plan.cancel).toEqual([])
  })

  it('restores a cancelled lecture together with its changed CIS fields', () => {
    const cancelled = block({ status: 'cancelled', location: 'Room 1' })
    const incoming = event({
      summary: 'Analysis',
      location: 'Room 2',
      start: '2026-12-01T12:00:00+01:00',
      end: '2026-12-01T13:00:00+01:00',
    })
    const plan = planCisImport([incoming], [cancelled], NOW)
    expect(plan.update).toEqual([
      {
        id: meta.id,
        patch: {
          status: 'planned',
          title: 'Analysis',
          location: 'Room 2',
          start: incoming.start,
          end: incoming.end,
          ...baselines(incoming),
        },
      },
    ])
  })

  it('skips repeated uids in one file and counts them', () => {
    const plan = planCisImport([event(), event({ summary: 'Duplicate' })], [], NOW)
    expect(plan.create).toHaveLength(1)
    expect(plan.create[0]?.title).toBe('Algorithms')
    expect(plan.skipped).toBe(1)
  })

  it('counts repeated uids in addition to all-day events skipped by the parser', () => {
    const lines = [
      'UID:allday',
      'DTSTART;VALUE=DATE:20261201',
      'DTEND;VALUE=DATE:20261202',
      'SUMMARY:Holiday',
    ]
    const duplicate = parseIcs(icsText(lines))
    duplicate.push(event(), event({ summary: 'Duplicate' }))
    expect(planCisImport(duplicate, [], NOW).skipped).toBe(2)
  })

  it('compares start/end as instants, not strings', () => {
    const existing = block({
      start: '2026-12-01T09:00:00Z',
      end: '2026-12-01T10:00:00Z',
      cisStart: '2026-12-01T09:00:00Z',
      cisEnd: '2026-12-01T10:00:00Z',
    })
    const equivalent = event({
      start: '2026-12-01T10:00:00+01:00',
      end: '2026-12-01T11:00:00+01:00',
    })
    expect(planCisImport([equivalent], [existing], NOW)).toEqual(emptyPlan)
  })

  it('still updates genuinely different instants', () => {
    const existing = block({ start: '2026-12-01T09:00:00Z', end: '2026-12-01T10:00:00Z' })
    const incoming = event({ start: '2026-12-01T10:00:00Z', end: '2026-12-01T11:00:00Z' })
    expect(planCisImport([incoming], [existing], NOW).update).toEqual([
      { id: meta.id, patch: { start: incoming.start, end: incoming.end, ...baselines(incoming) } },
    ])
  })

  it('keeps only the manually edited title and location', () => {
    const edited = block({
      title: 'My notes on algorithms',
      location: 'Library',
      cisTitle: 'Algorithms',
      cisLocation: 'Room 2',
      cisEdited: true,
    })
    const plan = planCisImport([event({ summary: 'Algorithms', location: 'Room 2' })], [edited], NOW)
    expect(plan.update).toEqual([])
    expect(plan.conflicts).toEqual([])
  })

  it('lets a field the user did not change follow CIS', () => {
    const edited = block({
      title: 'My notes on algorithms',
      location: 'Room 2',
      cisTitle: 'Algorithms',
      cisLocation: 'Room 2',
      cisEdited: true,
    })
    const incoming = event({ location: 'Online' })
    const plan = planCisImport([incoming], [edited], NOW)
    expect(plan.update).toEqual([{ id: meta.id, patch: { location: 'Online', ...baselines(incoming) } }])
    expect(plan.conflicts).toEqual([])
  })

  it('updates times the user did not change without a conflict', () => {
    const edited = block({ cisEdited: true })
    const incoming = event({
      start: '2026-12-01T12:00:00+01:00',
      end: '2026-12-01T13:00:00+01:00',
    })
    const plan = planCisImport([incoming], [edited], NOW)
    expect(plan.update).toEqual([
      { id: meta.id, patch: { start: incoming.start, end: incoming.end, ...baselines(incoming) } },
    ])
    expect(plan.conflicts).toEqual([])
  })

  it('keeps manual times when CIS did not change them', () => {
    const edited = block({
      start: '2026-12-01T12:00:00+01:00',
      end: '2026-12-01T13:00:00+01:00',
      cisEdited: true,
    })
    expect(planCisImport([event()], [edited], NOW)).toEqual(emptyPlan)
  })

  it('records a conflict only when user and CIS both changed the times', () => {
    const edited = block({
      start: '2026-12-01T12:00:00+01:00',
      end: '2026-12-01T13:00:00+01:00',
      cisEdited: true,
    })
    const incoming = event({
      start: '2026-12-01T14:00:00+01:00',
      end: '2026-12-01T15:00:00+01:00',
    })
    const plan = planCisImport([incoming], [edited], NOW)
    expect(plan.update).toEqual([{ id: meta.id, patch: baselines(incoming) }])
    expect(plan.conflicts).toHaveLength(1)
    expect(plan.conflicts[0]).toContain(meta.id)
  })

  it('updates a moved recurring instance by its original recurrence slot', () => {
    const moved = event({
      uid: 'weekly-1#2026-12-01T14:00:00+01:00',
      recurrenceId: '2026-12-01T10:00:00+01:00',
      start: '2026-12-01T14:00:00+01:00',
      end: '2026-12-01T15:00:00+01:00',
    })
    const existing = block({ cisUid: 'weekly-1#2026-12-01T10:00:00+01:00' })
    const plan = planCisImport([moved], [existing], NOW)
    expect(plan.update).toEqual([
      { id: meta.id, patch: { start: moved.start, end: moved.end, ...baselines(moved) } },
    ])
    expect(plan.cancel).toEqual([])
    expect(plan.create).toEqual([])
  })

  it('accepts whole entity files as existing blocks', () => {
    const file = { frontmatter: block(), body: 'note', path: 'calendar/blocks/x.md' }
    expect(planCisImport([event()], [file], NOW)).toEqual(emptyPlan)
  })

  it('does not re-cancel an already cancelled block', () => {
    const cancelled = block({ status: 'cancelled' })
    expect(planCisImport([event({ status: 'CANCELLED' })], [cancelled], NOW).cancel).toEqual([])
  })

  it('carries over the number of all-day events skipped by the parser', () => {
    const text = icsText([
      'UID:allday',
      'DTSTART;VALUE=DATE:20261201',
      'DTEND;VALUE=DATE:20261202',
      'SUMMARY:Holiday',
    ])
    expect(planCisImport(parseIcs(text), [], NOW).skipped).toBe(1)
  })

  it('does not mutate its inputs', () => {
    const events = [event({ summary: 'Changed' })]
    const existing = [block()]
    const snapshotEvents = structuredClone(events)
    const snapshotBlocks = structuredClone(existing)
    planCisImport(events, existing, NOW)
    expect(events).toEqual(snapshotEvents)
    expect(existing).toEqual(snapshotBlocks)
  })
})

describe('applyCisImport / importCisFile', () => {
  let root: string
  let store: FileDataStore

  beforeEach(async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'aos-cis-'))
    store = await createDataStore({ root, device: 'test-pc', watch: false })
  })

  afterEach(async () => {
    await store.close()
    await fs.rm(root, { recursive: true, force: true })
  })

  it('writes creates, updates and cancels through the store and returns counts', async () => {
    const existing = await store.write({ frontmatter: block() as never, body: 'My note' } as never)
    const id = existing.frontmatter['id'] as string
    const cancelledId = uidOf(9)
    await store.write({ frontmatter: block({ id: cancelledId, cisUid: 'gone-1' }) as never, body: '' } as never)
    const moved = event({ start: '2026-12-01T12:00:00+01:00', end: '2026-12-01T13:00:00+01:00' })
    const plan = planCisImport(
      [moved, event({ uid: 'new-1', summary: 'New course' }), event({ uid: 'gone-1', status: 'CANCELLED' })],
      [block({ id, cisUid: 'lecture-1' }), block({ id: cancelledId, cisUid: 'gone-1' })],
      NOW,
    )
    expect(plan.create).toHaveLength(1)
    expect(plan.update).toHaveLength(1)
    expect(plan.cancel).toEqual([cancelledId])

    const counts = await applyCisImport(store, plan)
    expect(counts).toEqual({ created: 1, updated: 1, cancelled: 1, conflicts: 0, skipped: 0 })

    const stored = await store.read('block', cancelledId)
    expect(stored?.frontmatter).toMatchObject({ status: 'cancelled', cisUid: 'gone-1' })
    const updated = await store.read('block', id)
    expect(updated?.frontmatter).toMatchObject({ start: moved.start, cisUid: 'lecture-1', cisStart: moved.start })
    expect(updated?.body).toBe('My note')
    const created = (await store.list('block', { where: { cisUid: 'new-1' } }))[0]
    expect(created?.frontmatter).toMatchObject({
      title: 'New course',
      source: 'cis',
      status: 'planned',
      cisTitle: 'New course',
    })
  })

  it('restores a cancelled lecture through the store', async () => {
    await store.write({ frontmatter: block({ status: 'cancelled' }) as never, body: '' } as never)
    const text = icsText([
      'UID:lecture-1',
      'DTSTART:20261201T100000',
      'DTEND:20261201T110000',
      'SUMMARY:Algorithms',
    ])
    expect(await importCisFile(store, text, NOW)).toMatchObject({ created: 0, updated: 1, cancelled: 0 })
    const stored = (await store.list('block'))[0]
    expect(stored?.frontmatter.status).toBe('planned')
  })

  it('is idempotent: importing the same .ics twice leaves an empty second plan', async () => {
    const text = icsText([
      'UID:lecture-1',
      'DTSTART:20261201T100000',
      'DTEND:20261201T110000',
      'SUMMARY:Algorithms',
      'LOCATION:Room 1',
    ])
    const first = await importCisFile(store, text, NOW)
    expect(first).toEqual({ created: 1, updated: 0, cancelled: 0, conflicts: 0, skipped: 0 })

    const stored = (await store.list('block', { where: { source: 'cis' } })).map((f) => f.frontmatter as CisBlock)
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({
      cisTitle: 'Algorithms',
      cisLocation: 'Room 1',
      cisStart: '2026-12-01T10:00:00+01:00',
      cisEnd: '2026-12-01T11:00:00+01:00',
    })
    expect(planCisImport(parseIcs(text), stored, NOW)).toEqual(emptyPlan)
    const second = await importCisFile(store, text, NOW)
    expect(second).toEqual({ created: 0, updated: 0, cancelled: 0, conflicts: 0, skipped: 0 })
  })

  it('applies a cancelled event and keeps it cancelled on the next import', async () => {
    await store.write({ frontmatter: block() as never, body: '' } as never)
    const text = icsText([
      'UID:lecture-1',
      'DTSTART:20261201T100000',
      'DTEND:20261201T110000',
      'SUMMARY:Algorithms',
      'STATUS:CANCELLED',
    ])
    expect(await importCisFile(store, text, NOW)).toMatchObject({ created: 0, cancelled: 1 })
    expect(await importCisFile(store, text, NOW)).toMatchObject({ created: 0, cancelled: 0 })
    const stored = await store.list('block')
    expect(stored[0]?.frontmatter.status).toBe('cancelled')
  })
})
