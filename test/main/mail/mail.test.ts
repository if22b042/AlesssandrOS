import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiRequest, AiResult } from '../../../src/main/ai/AiLayer'
import { createDataStore, type FileDataStore } from '../../../src/main/data/FileDataStore'
import { fetchNew } from '../../../src/main/mail/imap'
import { buildMailPrompt, parseMailAnalysis } from '../../../src/main/mail/prompt'
import { applyRules } from '../../../src/main/mail/rules'
import { mailToSelfCommand, syncMail, type MailState, type MailStateStore } from '../../../src/main/mail/sync'
import type { ImapClientLike, ImapMessage, MailAccount } from '../../../src/main/mail/types'

const BODY_MARKER = 'UNIQUE-BODY-MARKER-9f3a'
const PASSWORD = 'app-password-xyz'
const gmail: MailAccount = { id: 'gmail', host: 'imap.test', port: 993, user: 'me@gmail.test' }
const sogo: MailAccount = { id: 'sogo', host: 'mail.test', port: 993, user: 'ic25b001', address: 'ic25b001@fhtw.test' }

function msg(uid: number, over: { id?: string; from?: string; subject?: string; date?: string; body?: string } = {}): ImapMessage {
  return {
    uid,
    envelope: {
      messageId: over.id ?? `<m${uid}@test>`,
      subject: over.subject ?? `Subject ${uid}`,
      date: new Date(over.date ?? '2026-11-25T09:00:00Z'),
      from: [{ name: 'Sender', address: over.from ?? 'someone@example.test' }],
    },
    bodyParts: new Map([['text', Buffer.from(over.body ?? `Hello ${BODY_MARKER}`)]]),
  }
}

class FakeImap {
  calls: string[] = []
  lockOptions: { readOnly: boolean }[] = []
  fetchRanges: string[] = []
  constructor(private readonly messages: ImapMessage[]) {}
  client(): ImapClientLike {
    return {
      connect: () => {
        this.calls.push('connect')
        return Promise.resolve()
      },
      getMailboxLock: (path, options) => {
        this.calls.push(`lock:${path}`)
        this.lockOptions.push(options)
        return Promise.resolve({ release: () => this.calls.push('release') })
      },
      fetch: (range, query) => {
        this.calls.push('fetch')
        this.fetchRanges.push(range)
        expect(query.bodyParts[0]?.maxLength).toBe(8192)
        const since = Number(range.split(':')[0]) - 1
        const list = this.messages.filter((m) => m.uid > since)
        // Real servers return the last message for "n:*" even if it is older; emulate that.
        const out = list.length > 0 ? list : this.messages.slice(-1)
        return (async function* () {
          await Promise.resolve()
          for (const m of out) yield m
        })()
      },
      logout: () => {
        this.calls.push('logout')
        return Promise.resolve()
      },
    }
  }
}

function fakeAi(outputs: (req: AiRequest) => string | undefined): { run: (r: AiRequest) => Promise<AiResult>; requests: AiRequest[] } {
  const requests: AiRequest[] = []
  return {
    requests,
    run: (req) => {
      requests.push(req)
      const output = outputs(req)
      return Promise.resolve(output === undefined ? { ok: false, provider: 'local', error: 'down', durationMs: 1 } : { ok: true, provider: 'local', output, durationMs: 1 })
    },
  }
}

const memState = (): MailStateStore & { value: MailState } => {
  const s: MailStateStore & { value: MailState } = {
    value: { lastUid: {} },
    read: () => Promise.resolve(s.value),
    write: (v) => {
      s.value = v
      return Promise.resolve()
    },
  }
  return s
}

const secrets = { get: (name: string): string | null => (name.startsWith('mail.') ? PASSWORD : null) }

describe('fetchNew', () => {
  it('opens INBOX read-only, peeks a capped body part, and never flags, deletes or sends', async () => {
    const fake = new FakeImap([msg(1), msg(2), msg(3)])
    const mails = await fetchNew(gmail, 1, { password: PASSWORD, imap: () => fake.client() })
    expect(mails.map((m) => m.uid)).toEqual([2, 3])
    expect(fake.lockOptions).toEqual([{ readOnly: true }])
    expect(fake.calls).toEqual(['connect', 'lock:INBOX', 'fetch', 'release', 'logout'])
    expect(fake.fetchRanges).toEqual(['2:*'])
  })

  it('exposes no mutating IMAP method to the client seam', () => {
    const client = new FakeImap([]).client()
    expect(Object.keys(client).sort()).toEqual(['connect', 'fetch', 'getMailboxLock', 'logout'])
  })

  it('drops the phantom last message when nothing is new', async () => {
    const fake = new FakeImap([msg(1), msg(2)])
    expect(await fetchNew(gmail, 2, { password: PASSWORD, imap: () => fake.client() })).toEqual([])
  })

  it('caps a first run to the newest messages and strips HTML', async () => {
    const many = Array.from({ length: 10 }, (_, i) => msg(i + 1, { body: '<html><body><p>Hi&nbsp;there</p></body></html>' }))
    const mails = await fetchNew(gmail, 0, { password: PASSWORD, imap: () => new FakeImap(many).client(), maxMessages: 3 })
    expect(mails.map((m) => m.uid)).toEqual([8, 9, 10])
    expect(mails[0]?.text).toBe('Hi there')
  })
})

describe('parseMailAnalysis', () => {
  it('parses a full reply', () => {
    const a = parseMailAnalysis(
      'Sure:\n```json\n{"summary":"Table booked","importance":"important","why":"Time-critical","kind":"reservation","reservation":{"title":"Dinner","start":"2026-12-05T19:00:00+01:00","location":"Café X","provider":"Café X"}}\n```',
      'Booking',
    )
    expect(a).toMatchObject({ importance: 'important', kind: 'reservation', why: 'Time-critical' })
    expect(a.reservation?.title).toBe('Dinner')
  })

  it.each([undefined, '', 'no json here', '{broken', '[1,2]', '{"importance":7,"summary":5,"reservation":"x","deadline":{"title":"t","date":"2026-13-45"}}'])(
    'never throws and falls back for %j',
    (out) => {
      const a = parseMailAnalysis(out, 'Fallback subject')
      expect(a.importance).toBe('normal')
      expect(a.summary).toBe('Fallback subject')
      expect(a.kind).toBe('plain')
      expect(a.reservation).toBeUndefined()
      expect(a.deadline).toBeUndefined()
    },
  )

  it('clips the summary to 25 words and rejects bad dates', () => {
    const words = Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ')
    const a = parseMailAnalysis(JSON.stringify({ summary: words, importance: 'low', reservation: { title: 'x', start: 'tomorrow' } }), 's')
    expect(a.summary.split(' ')).toHaveLength(25)
    expect(a.reservation).toBeUndefined()
    expect(a.importance).toBe('low')
  })

  it('caps the prompt body at 8 kB', () => {
    const prompt = buildMailPrompt({ fromName: 'A', fromAddress: 'a@b.test', subject: 's', date: 'd', text: 'x'.repeat(20000) })
    expect(prompt.length).toBeLessThan(8192 + 1500)
  })
})

describe('applyRules', () => {
  const mail = { fromAddress: 'prof@fhtw.test', subject: 'Exam schedule', summary: 'About the exam' }
  const rules = (a: string[], n: string[] = []) => ({ alwaysImportant: a, neverImportant: n })

  it('matches sender, domain and keyword', () => {
    expect(applyRules('low', rules(['prof@fhtw.test']), mail).importance).toBe('important')
    expect(applyRules('low', rules(['fhtw.test']), mail).importance).toBe('important')
    expect(applyRules('low', rules(['@fhtw.test']), mail).importance).toBe('important')
    expect(applyRules('low', rules(['exam']), mail).importance).toBe('important')
    expect(applyRules('important', rules([], ['EXAM']), mail).importance).toBe('low')
    expect(applyRules('normal', rules(['other.test']), mail).importance).toBe('normal')
  })

  it('does not match a domain as a substring of another domain; always beats never', () => {
    expect(applyRules('normal', rules(['hw.test']), mail).importance).toBe('normal')
    expect(applyRules('normal', rules(['exam'], ['exam']), mail).importance).toBe('important')
  })
})

describe('mailToSelfCommand', () => {
  it('accepts own address with [AOS] only', () => {
    expect(mailToSelfCommand(sogo, { fromAddress: 'ic25b001@fhtw.test', subject: '[AOS] move gym to friday', text: '' })).toBe('move gym to friday')
    expect(mailToSelfCommand(sogo, { fromAddress: 'ic25b001@fhtw.test', subject: '[aos]', text: '\nadd run tomorrow\n' })).toBe('add run tomorrow')
    expect(mailToSelfCommand(sogo, { fromAddress: 'evil@x.test', subject: '[AOS] do it', text: '' })).toBeUndefined()
    expect(mailToSelfCommand(sogo, { fromAddress: 'ic25b001@fhtw.test', subject: 'hello', text: '' })).toBeUndefined()
    expect(mailToSelfCommand(gmail, { fromAddress: 'me@gmail.test', subject: '[AOS] x', text: '' })).toBe('x')
  })
})

describe('syncMail', () => {
  let root: string
  let store: FileDataStore
  const now = () => new Date('2026-11-26T10:00:00Z')

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'aos-mail-'))
    store = await createDataStore({ root, device: 'test-pc', watch: false })
  })
  afterEach(async () => {
    await store.close()
    rmSync(root, { recursive: true, force: true })
  })

  const run = (messages: ImapMessage[], ai: ReturnType<typeof fakeAi>, state = memState(), extra: Partial<Parameters<typeof syncMail>[0]> = {}) =>
    syncMail({ accounts: [gmail], secrets, imap: () => new FakeImap(messages).client(), ai, store, now, state, ...extra })

  const allFiles = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n)
      return statSync(p).isDirectory() ? allFiles(p) : [p]
    })

  it('stores summaries per Vienna day, sends mail text to the local task only, never stores the body', async () => {
    const ai = fakeAi(() => '{"summary":"Short","importance":"important","why":"Because"}')
    const res = await run([msg(1, { date: '2026-11-25T23:30:00Z' }), msg(2, { date: '2026-11-26T08:00:00Z' })], ai)
    expect(res).toMatchObject({ fetched: 2, stored: 2, errors: [] })
    const days = await store.list('mail-day')
    // 23:30Z on the 25th is already the 26th in Vienna, so both mails share one day file.
    expect(days.map((d) => d.frontmatter.date)).toEqual(['2026-11-26'])
    expect(days[0]?.frontmatter.items).toHaveLength(2)
    expect(days[0]?.frontmatter.private).toBe(true)
    expect(ai.requests[0]).toMatchObject({ task: 'mail-classification', input: [{ source: 'mail-summary' }] })
    expect(ai.requests[0]?.input[0]?.text).toContain(BODY_MARKER)
    for (const file of allFiles(root)) expect(readFileSync(file, 'utf8')).not.toContain(BODY_MARKER)
  })

  it('dedupes by messageId and preserves user corrections on re-fetch', async () => {
    const ai = fakeAi(() => '{"summary":"S","importance":"low"}')
    const state = memState()
    await run([msg(1)], ai, state)
    const day = (await store.list('mail-day'))[0]!
    const corrected = { ...day.frontmatter, items: day.frontmatter.items.map((i) => ({ ...i, corrected: 'important' as const })) }
    await store.write({ frontmatter: corrected, body: day.body })

    const again = await run([msg(1)], ai, memState())
    expect(again.stored).toBe(0)
    expect(ai.requests).toHaveLength(1)
    const items = (await store.list('mail-day'))[0]!.frontmatter.items
    expect(items).toHaveLength(1)
    expect(items[0]?.corrected).toBe('important')
  })

  it('keeps the last UID per account and only fetches newer mail next time', async () => {
    const ai = fakeAi(() => '{"summary":"S","importance":"normal"}')
    const state = memState()
    await run([msg(5), msg(7)], ai, state)
    expect(state.value.lastUid).toEqual({ gmail: 7 })
    const fake = new FakeImap([msg(5), msg(7), msg(9)])
    await syncMail({ accounts: [gmail], secrets, imap: () => fake.client(), ai, store, now, state })
    expect(fake.fetchRanges).toEqual(['8:*'])
    expect(state.value.lastUid.gmail).toBe(9)
  })

  it('applies rules after the model', async () => {
    const ai = fakeAi(() => '{"summary":"S","importance":"low"}')
    await run([msg(1, { from: 'boss@corp.test' })], ai, memState(), { rules: { alwaysImportant: ['corp.test'], neverImportant: [] } })
    const item = (await store.list('mail-day'))[0]!.frontmatter.items[0]!
    expect(item.importance).toBe('important')
    expect(item.why).toContain('rule')
  })

  it('falls back calmly when the AI fails or answers garbage', async () => {
    const down = await run([msg(1, { subject: 'Plain subject' })], fakeAi(() => undefined))
    expect(down.errors).toEqual([])
    const item = (await store.list('mail-day'))[0]!.frontmatter.items[0]!
    expect(item).toMatchObject({ importance: 'normal', summary: 'Plain subject' })
  })

  it('creates suggestions (BR-01) with source and reason, and never twice', async () => {
    const reply = JSON.stringify({
      summary: 'Booking',
      importance: 'normal',
      reservation: { title: 'Train to Graz', start: '2026-12-05T08:00:00+01:00', provider: 'ÖBB' },
      deadline: { title: 'Pay ticket', date: '2026-12-01' },
    })
    const ai = fakeAi(() => reply)
    const res = await run([msg(1)], ai)
    expect(res.suggestions).toBe(2)
    const sugs = (await store.list('suggestion')).map((s) => s.frontmatter)
    const reservation = sugs.find((s) => s.payload.origin === 'reservation')!
    expect(reservation).toMatchObject({ kind: 'new-block', state: 'pending' })
    expect(reservation.reason).toBe('Reservation mail from ÖBB, 2026-11-25')
    expect(reservation.payload.source).toEqual({ account: 'gmail', messageId: '<m1@test>' })
    expect(sugs.find((s) => s.payload.origin === 'deadline')?.payload.milestone).toEqual({ title: 'Pay ticket', date: '2026-12-01' })

    // Re-run after losing the state and the day file: suggestions are still not duplicated.
    const day = (await store.list('mail-day'))[0]!
    await store.delete('mail-day', day.frontmatter.id)
    const again = await run([msg(1)], ai, memState())
    expect(again.suggestions).toBe(0)
    expect(await store.list('suggestion')).toHaveLength(2)
  })

  it('turns cancellations and timetable changes into calendar-change suggestions', async () => {
    const reply = JSON.stringify({
      summary: 'x',
      importance: 'normal',
      reservation: { title: 'Dentist', start: '2026-12-02T10:00:00+01:00', cancels: true },
      timetableChange: { title: 'Maths', start: '2026-12-03T10:00:00+01:00', location: 'Room 5' },
    })
    await run([msg(1)], fakeAi(() => reply))
    const sugs = (await store.list('suggestion')).map((s) => s.frontmatter)
    expect(sugs.map((s) => s.kind)).toEqual(['calendar-change', 'calendar-change'])
    expect(sugs.find((s) => s.payload.origin === 'reservation')?.payload.cancels).toBe(true)
  })

  it('returns [AOS] mail-to-self as commands without calling the AI or executing anything', async () => {
    const ai = fakeAi(() => '{}')
    const res = await syncMail({
      accounts: [sogo],
      secrets,
      imap: () => new FakeImap([msg(1, { from: 'ic25b001@fhtw.test', subject: '[AOS] plan study block' })]).client(),
      ai,
      store,
      now,
      state: memState(),
    })
    expect(res.commands).toEqual(['plan study block'])
    expect(ai.requests).toHaveLength(0)
  })

  it('hands commands to the sink and only advances the UID once it resolved', async () => {
    const state = memState()
    const fake = new FakeImap([msg(1, { from: 'ic25b001@fhtw.test', subject: '[AOS] plan study block' })])
    const ai = fakeAi(() => '{}')
    const sync = (onCommands: (c: string[]) => Promise<void>) =>
      syncMail({ accounts: [sogo], secrets, imap: () => fake.client(), ai, store, now, state, onCommands })

    const failing = vi.fn().mockRejectedValue(new Error('disk full'))
    const failed = await sync(failing)
    expect(failing).toHaveBeenCalledWith(['plan study block'])
    expect(failed.errors).toHaveLength(1)
    expect(failed.commands).toEqual([])
    expect(state.value.lastUid).toEqual({})
    expect(await store.list('mail-day')).toHaveLength(0)

    const received: string[][] = []
    const ok = await sync((c) => {
      received.push(c)
      return Promise.resolve()
    })
    expect(received).toEqual([['plan study block']])
    expect(ok.errors).toEqual([])
    expect(ok.commands).toEqual(['plan study block'])
    expect(state.value.lastUid.sogo).toBe(1)
  })

  it('reports calm errors per account without leaking the password and keeps going', async () => {
    const state = memState()
    const failing: ImapClientLike = { ...new FakeImap([]).client(), connect: () => Promise.reject(new Error(`login failed for ${PASSWORD}`)) }
    const res = await syncMail({
      accounts: [gmail, sogo],
      secrets: { get: (n) => (n === 'mail.gmail.password' ? PASSWORD : null) },
      imap: () => failing,
      ai: fakeAi(() => '{}'),
      store,
      now,
      state,
    })
    expect(res.errors).toHaveLength(2)
    expect(res.errors.join('\n')).not.toContain(PASSWORD)
    expect(res.errors[1]).toContain('no password')
    expect(state.value.lastUid).toEqual({})
  })
})
