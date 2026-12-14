import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CIS_SESSION_SECRET } from '../../../src/main/cis'
import type { FetchLike } from '../../../src/main/moodle/client'
import { registerCis } from '../../../src/main/wiring/cis'
import { harness, tmpEnv, type Tmp } from '../wiring/helpers'

let env: Tmp
beforeEach(async () => {
  env = await tmpEnv()
  const dir = join(env.dir, 'uni', 'WS2099', 'Course-A')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, '.moodle.json'), JSON.stringify({ files: {}, courseId: 777 }))
})
afterEach(() => env.cleanup())

const json = (b: unknown): Response => new Response(JSON.stringify(b), { status: 200 })
function fakeCis(counter: { n: number }): FetchLike {
  return (url) => {
    counter.n++
    if (url.endsWith('/getProfileViewData')) return Promise.resolve(json({ data: { retval: [{ student_uid: 'x1', person_id: 7 }] } }))
    if (url.includes('/getAllAnwQuotasForLvaByUID?')) return Promise.resolve(json({ meta: { $aktuellesSem: { studiensemester_kurzbz: 'WS2099' } }, data: [{ bezeichnung: 'Course A', lehrveranstaltung_id: 11, anwesenheit: 90 }] }))
    if (url.endsWith('/getLvMenu/11/WS2099')) return Promise.resolve(json({ data: [{ link: 'https://moodle.example.test/course/view.php?id=777' }] }))
    if (url.endsWith('/Lehre/LV/WS2099/11')) return Promise.resolve(json({ data: { ects: '5.00' } }))
    return Promise.resolve(json({}))
  }
}

describe('cis:course', () => {
  it('returns the CIS course linked by Moodle id, and uses the cache for the next call', async () => {
    const h = harness()
    const counter = { n: 0 }
    env.secrets.set(CIS_SESSION_SECRET, 'S=1')
    registerCis({ handle: h.handle, secrets: env.secrets, dataRoot: env.dir, fetch: fakeCis(counter) })
    expect(await h.call('cis:course', { course: 'WS2099/Course-A' })).toMatchObject({ name: 'Course A', ects: 5, attendance: 90, moodleId: 777 })
    const after = counter.n
    expect(await h.call('cis:course', { course: 'WS2099/Course-A' })).toMatchObject({ ects: 5 })
    expect(counter.n).toBe(after)
    expect(JSON.parse(await readFile(join(env.dir, 'uni', '.cis.json'), 'utf8'))).toHaveProperty('study.courses')
  })
  it('is null for a subject without a Moodle link, and asks to sign in when there is no session', async () => {
    const h = harness()
    registerCis({ handle: h.handle, secrets: env.secrets, dataRoot: env.dir, fetch: fakeCis({ n: 0 }) })
    expect(await h.call('cis:course', { course: 'WS2099/Other' })).toBeNull()
    await expect(h.call('cis:course', { course: 'WS2099/Course-A' })).rejects.toThrow('Sign in again')
  })
})
