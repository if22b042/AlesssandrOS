import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDigestQueue, createStudyEnv, registerStudy } from '../../../src/main/umberto'
import { CHANNELS } from '../../../src/shared/ipc/channels'
import { harness, tmpEnv, type Tmp } from './helpers'

let env: Tmp
beforeEach(async () => {
  env = await tmpEnv()
})
afterEach(() => env.cleanup())

const NOW = new Date('2026-12-10T10:00:00Z')

function studyEnvFor(root: string, store: Tmp['store']): ReturnType<typeof createStudyEnv> {
  return createStudyEnv({ dataRoot: root, store, ai: { run: async () => ({ ok: false }) } as never, fallbackActive: () => false, now: () => NOW })
}

describe('study wiring', () => {
  it('registers the four study channels', () => {
    const studyEnv = studyEnvFor(join(env.dir, 'data'), env.store)
    const h = harness()
    registerStudy({ handle: h.handle, env: studyEnv, queue: createDigestQueue(studyEnv), aiStatus: () => ({ fallback: { active: false } }) })
    const u = CHANNELS.umberto
    for (const c of [u.ask, u.lesson, u.chat, u.studyStatus]) expect(h.channels()).toContain(c)
  })

  it('exams() matches upcoming milestones to current-semester courses by name', async () => {
    const root = join(env.dir, 'data')
    await mkdir(join(root, 'uni', 'WS2026', 'algorithms'), { recursive: true })
    await mkdir(join(root, 'uni', 'WS2026', 'physics'), { recursive: true })
    const base = { created: NOW.toISOString(), updated: NOW.toISOString(), device: 'test-pc' }
    const ms = (title: string, date: string, id: string): Promise<unknown> =>
      env.store.write({ frontmatter: { ...base, id, type: 'milestone', title, date } as never, body: '' })
    await ms('Algorithms exam', '2027-01-20', '01JFAKE0000000000000000001')
    await ms('Physics exam', '2026-11-01', '01JFAKE0000000000000000002')
    expect(await studyEnvFor(root, env.store).exams()).toEqual([{ course: 'WS2026/algorithms', date: '2027-01-20', milestoneId: '01JFAKE0000000000000000001', title: 'Algorithms exam' }])
  })
})
