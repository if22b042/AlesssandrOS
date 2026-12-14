import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerChats } from '../../../src/main/wiring/chats'
import { registerGames } from '../../../src/main/wiring/games'
import { registerHistoryStatus } from '../../../src/main/wiring/history'
import { mailAccounts, queueCommands, registerMail } from '../../../src/main/wiring/mail'
import { registerMoodle } from '../../../src/main/wiring/moodle'
import { registerProjects } from '../../../src/main/wiring/projects'
import { migrateSettings, patchSettings } from '../../../src/main/wiring/settings'
import { registerSogo } from '../../../src/main/wiring/sogo'
import { registerTito, titoSegments } from '../../../src/main/wiring/tito'
import type { ChatSession } from '../../../src/main/chats/types'
import { harness, tmpEnv, type Tmp } from './helpers'

let env: Tmp
beforeEach(async () => {
  env = await tmpEnv()
})
afterEach(() => env.cleanup())

const ULID = '01JABCDEFGHJKMNPQRSTVWXYZ0'

describe('moodle', () => {
  const moodleFetch = (async (url: string, init?: RequestInit) => {
    const body = String(init?.body ?? '')
    const json = (v: unknown) => ({ ok: true, status: 200, json: async () => v })
    if (url.endsWith('/login/token.php')) return json(body.includes('password=good') ? { token: 'tok123' } : { error: 'bad', errorcode: 'invalidlogin' })
    if (body.includes('core_webservice_get_site_info')) return json({ userid: 1 })
    if (body.includes('core_enrol_get_users_courses')) return json([])
    return json({ events: [] })
  }) as never

  it('signs in without storing the password, stores the token and the user name', async () => {
    const h = harness()
    const settings = () => migrateSettings(env.store)
    const w = registerMoodle({ handle: h.handle, store: env.store, secrets: env.secrets, dataRoot: env.dir, settings, fetch: moodleFetch })
    expect(h.channels().sort()).toEqual(['moodle:grades-fetch', 'moodle:sign-in', 'moodle:status', 'moodle:sync-now'])
    expect(await h.call('moodle:status')).toMatchObject({ signedIn: false, configured: false })
    const status = await h.call('moodle:sign-in', { user: 'ale', password: 'good' })
    expect(status).toMatchObject({ signedIn: true, configured: true })
    expect(env.secrets.get('moodle.token')).toBe('tok123')
    expect(env.secrets.has('moodle.password')).toBe(false)
    expect((await settings()).moodle?.user).toBe('ale')
    await w.job.runNow()
    expect(w.job.state().lastError).toBeNull()
    expect(JSON.stringify(await h.call('moodle:sync-now'))).not.toContain('good')
  })

  it('calls afterSync after a sync, not when the sync is skipped', async () => {
    const h = harness()
    const afterSync = vi.fn()
    const w = registerMoodle({ handle: h.handle, store: env.store, secrets: env.secrets, dataRoot: env.dir, settings: () => migrateSettings(env.store), fetch: moodleFetch, afterSync })
    await w.job.runNow()
    expect(afterSync).not.toHaveBeenCalled()
    env.secrets.set('moodle.token', 'tok123')
    await w.job.runNow()
    expect(afterSync).toHaveBeenCalledTimes(1)
  })

  it('a rejecting afterSync causes no unhandled rejection and does not fail the sync', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (r: unknown): void => void unhandled.push(r)
    process.on('unhandledRejection', onUnhandled)
    try {
      const h = harness()
      const afterSync = vi.fn(() => Promise.reject(new Error('scan failed')))
      const w = registerMoodle({ handle: h.handle, store: env.store, secrets: env.secrets, dataRoot: env.dir, settings: () => migrateSettings(env.store), fetch: moodleFetch, afterSync })
      env.secrets.set('moodle.token', 'tok123')
      await w.job.runNow()
      await new Promise((r) => setTimeout(r, 20))
      expect(afterSync).toHaveBeenCalledTimes(1)
      expect(w.job.state().lastError).toBeNull()
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('a wrong password fails calmly and stores nothing', async () => {
    const h = harness()
    registerMoodle({ handle: h.handle, store: env.store, secrets: env.secrets, dataRoot: env.dir, settings: () => migrateSettings(env.store), fetch: moodleFetch })
    await expect(h.call('moodle:sign-in', { user: 'ale', password: 'bad' })).rejects.toThrow(/sign-in failed/)
    expect(env.secrets.has('moodle.token')).toBe(false)
  })

  it('validates the payload and skips sync when not signed in', async () => {
    const h = harness()
    const w = registerMoodle({ handle: h.handle, store: env.store, secrets: env.secrets, dataRoot: env.dir, settings: () => migrateSettings(env.store), fetch: moodleFetch })
    await expect(h.call('moodle:sign-in', { user: '', password: 'x' })).rejects.toThrow(/invalid request/)
    await expect(h.call('moodle:sign-in', { user: 'a', password: 'x', token: 'y' })).rejects.toThrow(/unrecognized_keys/)
    await expect(w.signInWithConfiguredUser('x')).rejects.toThrow(/user name/)
    expect(await h.call('moodle:sync-now')).toMatchObject({ signedIn: false, lastRun: null })
  })
})

describe('sogo', () => {
  it('is unconfigured without a user and syncs nothing', async () => {
    const h = harness()
    const fetchFake = vi.fn()
    const { job } = registerSogo({ handle: h.handle, store: env.store, secrets: env.secrets, settings: () => migrateSettings(env.store), fetch: fetchFake as never })
    expect(h.channels().sort()).toEqual(['sogo:status', 'sogo:sync-now'])
    expect(await h.call('sogo:sync-now')).toMatchObject({ configured: false, lastRun: null })
    expect(fetchFake).not.toHaveBeenCalled()
    expect(job.state().syncing).toBe(false)
  })

  it('reports a calm error when the password is missing', async () => {
    await patchSettings(env.store, (s) => ({ ...s, sogo: { user: 'ale' } }))
    const h = harness()
    registerSogo({ handle: h.handle, store: env.store, secrets: env.secrets, settings: () => migrateSettings(env.store), fetch: vi.fn() as never })
    expect(await h.call('sogo:sync-now')).toMatchObject({ configured: true, lastError: 'SOGo: no password stored yet' })
  })
})

describe('mail', () => {
  it('builds accounts from settings', async () => {
    const s = await patchSettings(env.store, (cur) => ({ ...cur, mail: { gmail: { user: 'a@gmail.com' }, sogo: { user: 'ale', host: 'imap.example.org' }, alwaysImportant: [], neverImportant: [] } }))
    expect(mailAccounts(s).map((a) => [a.id, a.user, a.host])).toEqual([
      ['gmail', 'a@gmail.com', 'imap.gmail.com'],
      ['sogo', 'ale', 'imap.example.org'],
    ])
  })

  it('queues mail-to-self commands as pending command entities', async () => {
    await queueCommands(env.store, ['move run to friday'], new Date('2026-11-26T10:00:00Z'), 'pc')
    const [c] = await env.store.list('command')
    expect(c?.frontmatter).toMatchObject({ raw: 'move run to friday', result: 'pending' })
  })

  it('mail:correct writes `corrected` and validates input', async () => {
    const h = harness()
    registerMail({ handle: h.handle, store: env.store, secrets: env.secrets, ai: { run: vi.fn() }, settings: () => migrateSettings(env.store), userDataDir: env.dir, device: 'pc' })
    expect(h.channels().sort()).toEqual(['mail:correct', 'mail:status', 'mail:sync-now'])
    await env.store.write({
      frontmatter: {
        id: ULID,
        type: 'mail-day',
        created: '2026-11-26T10:00:00Z',
        updated: '2026-11-26T10:00:00Z',
        device: 'pc',
        date: '2026-11-26',
        private: true,
        items: [{ account: 'gmail', messageId: 'm1', from: 'x', subject: 's', date: '2026-11-26T09:00:00Z', summary: 'sum', importance: 'low' }],
      },
      body: '',
    })
    await h.call('mail:correct', { date: '2026-11-26', messageId: 'm1', importance: 'important' })
    expect((await env.store.list('mail-day'))[0]?.frontmatter.items[0]?.corrected).toBe('important')
    await expect(h.call('mail:correct', { date: '2026-11-26', messageId: 'nope', importance: 'low' })).rejects.toThrow(/no such mail/)
    await expect(h.call('mail:correct', { date: 'x', messageId: 'm1', importance: 'low' })).rejects.toThrow(/invalid request/)
    await expect(h.call('mail:correct', { date: '2026-11-26', messageId: 'm1', importance: 'urgent' })).rejects.toThrow(/invalid request/)
    expect(await h.call('mail:sync-now')).toMatchObject({ configured: false, accounts: {} })
  })
})

describe('games', () => {
  const setup = () => {
    const h = harness()
    const openExternal = vi.fn(async () => undefined)
    const launchExe = vi.fn(async () => undefined)
    const fs = { readFile: vi.fn(), readdir: vi.fn(), exists: vi.fn(async () => true) }
    registerGames({ handle: h.handle, dataRoot: join(env.dir, 'data'), openExternal, launchExe, fs: fs as never, readRegistry: async () => null })
    return { h, openExternal, launchExe }
  }

  it('launches Steam games only by digit ids', async () => {
    const { h, openExternal } = setup()
    await h.call('games:launch', { appId: '730' })
    expect(openExternal).toHaveBeenCalledWith('steam://rungameid/730')
    for (const appId of ['730/../x', '73a', 'http://evil', '', '1 2', '1234567890123']) {
      await expect(h.call('games:launch', { appId })).rejects.toThrow(/invalid request/)
    }
    expect(openExternal).toHaveBeenCalledTimes(1)
  })

  it('launches only registered manual exes; rejects arbitrary paths and mixed payloads', async () => {
    const { h, launchExe } = setup()
    await expect(h.call('games:launch', { exePath: 'C:\\Windows\\System32\\cmd.exe' })).rejects.toThrow(/invalid request/)
    await expect(h.call('games:launch', { manualId: 'unknown' })).rejects.toThrow(/unknown game/)
    await expect(h.call('games:launch', { appId: '1', manualId: 'x' })).rejects.toThrow(/invalid request/)
    const game = (await h.call('games:add-manual', { name: 'Doom', exePath: 'C:\\Games\\doom.exe' })) as { id: string }
    await h.call('games:launch', { manualId: game.id })
    expect(launchExe).toHaveBeenCalledWith('C:\\Games\\doom.exe')
    const list = (await h.call('games:list')) as { games: { id: string }[] }
    expect(list.games.map((g) => g.id)).toContain(`manual:${game.id}`)
    expect(await h.call('games:remove-manual', { id: game.id })).toBe(true)
    expect(await h.call('games:remove-manual', { id: game.id })).toBe(false)
  })

  it('refuses to register a non-exe or relative path', async () => {
    const { h } = setup()
    await expect(h.call('games:add-manual', { name: 'x', exePath: 'C:\\Games\\run.bat' })).rejects.toThrow(/\.exe/)
    await expect(h.call('games:add-manual', { name: 'x', exePath: 'doom.exe' })).rejects.toThrow(/absolute/)
  })
})

const session = (over: Partial<ChatSession> = {}): ChatSession => ({
  id: 'abcdef12-3456-7890-abcd-ef1234567890',
  file: 'C:\\x\\a.jsonl',
  cwd: 'C:\\proj\\app',
  project: 'C:\\proj\\app',
  isWorktree: false,
  startedAt: '2026-11-25T10:00:00Z',
  lastAt: '2026-11-25T11:00:00Z',
  messageCount: 3,
  firstUserText: 'hello',
  ...over,
})
const fakeChatFs = () => ({
  readdir: async (p: string) => (p.endsWith('projects') ? [{ name: 'C--proj-app', isDirectory: () => true, isFile: () => false }] : [{ name: 'abcdef12-3456-7890-abcd-ef1234567890.jsonl', isDirectory: () => false, isFile: () => true }]),
  lines: async function* () {
    yield JSON.stringify({ type: 'user', sessionId: 'abcdef12-3456-7890-abcd-ef1234567890', cwd: 'C:\\proj\\app', timestamp: '2026-11-25T10:00:00Z', message: { role: 'user', content: 'hello' } })
  },
})

describe('chats', () => {
  const setup = (over = {}) => {
    const h = harness()
    const spawnDetached = vi.fn(async () => undefined)
    const svc = registerChats({
      handle: h.handle,
      dataRoot: join(env.dir, 'data'),
      claudeProjectsRoot: 'C:\\home\\.claude\\projects',
      chatFs: fakeChatFs() as never,
      spawnDetached,
      dirExists: async () => true,
      ...over,
    })
    return { h, spawnDetached, svc }
  }

  it('lists, searches and organises chats; the org file is persisted in the data folder', async () => {
    const { h } = setup()
    const list = (await h.call('chats:list', { refresh: true })) as { total: number }
    expect(list.total).toBeGreaterThanOrEqual(0)
    const org = (await h.call('chats:org', { op: 'create-folder', name: 'Work' })) as { folders: { id: string }[] }
    expect(org.folders).toHaveLength(1)
    const id = 'abcdef12-3456-7890-abcd-ef1234567890'
    const moved = (await h.call('chats:org', { op: 'move-chat', chatId: id, folderId: org.folders[0]?.id ?? null })) as { chatFolder: Record<string, string> }
    expect(moved.chatFolder[id]).toBe(org.folders[0]?.id)
    await expect(h.call('chats:org', { op: 'move-chat', chatId: id, folderId: 'missing' })).rejects.toThrow(/no such folder/)
    await expect(h.call('chats:org', { op: 'drop-table' })).rejects.toThrow(/invalid request/)
    await expect(h.call('chats:org', { op: 'create-folder', name: '' })).rejects.toThrow(/invalid request/)
    await expect(h.call('chats:list', { query: 5 })).rejects.toThrow(/invalid request/)
  })

  it('resume spawns with argument arrays in the chat folder; unknown ids and bad ids are rejected', async () => {
    const { h, spawnDetached, svc } = setup()
    expect((await svc.sessions(true)).sessions[0]?.id).toBe('abcdef12-3456-7890-abcd-ef1234567890')
    await h.call('chats:resume', { id: 'abcdef12-3456-7890-abcd-ef1234567890' })
    expect(spawnDetached).toHaveBeenCalledWith('wt.exe', ['-d', 'C:\\proj\\app', 'claude', '--resume', 'abcdef12-3456-7890-abcd-ef1234567890'], 'C:\\proj\\app')
    await expect(h.call('chats:resume', { id: 'zzzzzzzz-unknown' })).rejects.toThrow(/unknown chat/)
    await expect(h.call('chats:resume', { id: 'a b; calc' })).rejects.toThrow(/invalid request/)
    await expect(h.call('chats:resume', { id: 'abcdef12-3456-7890-abcd-ef1234567890', cmd: 'x' })).rejects.toThrow(/unrecognized_keys/)
  })

  it('falls back to the console when Windows Terminal is missing', async () => {
    const spawnDetached = vi.fn().mockRejectedValueOnce(new Error('ENOENT')).mockResolvedValue(undefined)
    const { h } = setup({ spawnDetached })
    await h.call('chats:resume', { id: 'abcdef12-3456-7890-abcd-ef1234567890' })
    expect(spawnDetached).toHaveBeenLastCalledWith('cmd.exe', ['/d', '/c', 'start', '', 'claude', '--resume', 'abcdef12-3456-7890-abcd-ef1234567890'], 'C:\\proj\\app')
  })

  it('refuses when the project folder is gone', async () => {
    const { h, spawnDetached } = setup({ dirExists: async () => false })
    await expect(h.call('chats:resume', { id: 'abcdef12-3456-7890-abcd-ef1234567890' })).rejects.toThrow(/no longer exists/)
    expect(spawnDetached).not.toHaveBeenCalled()
  })
})

describe('projects', () => {
  const setup = () => {
    const h = harness()
    const execFile = vi.fn(async () => ({ stdout: '', stderr: '' }))
    registerProjects({
      handle: h.handle,
      dataRoot: join(env.dir, 'data'),
      userDataDir: env.dir,
      sessions: async () => ({ sessions: [session(), session({ id: 'other-session-1', project: 'C:\\elsewhere' })] }),
      fetch: async () => {
        throw new Error('down')
      },
      execFile,
      spawn: vi.fn() as never,
      touchFs: { readdir: async () => [], mtimeMs: async () => 0 },
      folderExists: async () => true,
    })
    return { h, execFile }
  }
  const input = { name: 'App', folder: 'C:\\proj\\app' }

  it('registers every projects channel', () => {
    const { h } = setup()
    expect(h.channels().sort()).toEqual(
      ['add', 'add-todo', 'chats', 'list', 'open-editor', 'open-folder', 'remove', 'start', 'start-claude', 'stop', 'update', 'update-status'].map((a) => `projects:${a}`).sort(),
    )
  })

  it('adds, lists, updates, removes; validates strictly', async () => {
    const { h } = setup()
    const p = (await h.call('projects:add', input)) as { id: string }
    expect(await h.call('projects:list')).toMatchObject([{ project: { name: 'App' }, status: 'down', statusFile: null }])
    await h.call('projects:update', { ...input, id: p.id, name: 'App 2' })
    expect(await h.call('projects:list')).toMatchObject([{ project: { name: 'App 2' } }])
    await expect(h.call('projects:update', { ...input, id: 'nope' })).rejects.toThrow(/unknown project/)
    await expect(h.call('projects:add', { ...input, id: 'x' })).rejects.toThrow(/unrecognized_keys/)
    await expect(h.call('projects:add', { name: '', folder: 'C:\\x' })).rejects.toThrow(/invalid request/)
    await expect(h.call('projects:add', { ...input, folder: 'relative' })).rejects.toThrow(/absolute/)
    await expect(h.call('projects:add', { ...input, url: 'file:///etc/passwd' })).rejects.toThrow(/http/)
    expect(await h.call('projects:remove', { id: p.id })).toBe(true)
    expect(await h.call('projects:remove', { id: p.id })).toBe(false)
  })

  it('returns only the chats of that project and passes sessions to the status update', async () => {
    const { h, execFile } = setup()
    const p = (await h.call('projects:add', input)) as { id: string }
    expect(((await h.call('projects:chats', { id: p.id })) as ChatSession[]).map((s) => s.id)).toEqual(['abcdef12-3456-7890-abcd-ef1234567890'])
    expect(await h.call('projects:update-status', { id: p.id })).toMatchObject({ ok: true })
    const call = execFile.mock.calls[0] as unknown as [string, string[], { input: string }]
    expect(call[2].input).toContain('C:\\x\\a.jsonl')
    expect(call[2].input).not.toContain('other-session-1')
  })

  it('adds a to-do to STATUS.md atomically and rejects unknown projects', async () => {
    const { h } = setup()
    const folder = join(env.dir, 'proj')
    await mkdir(folder, { recursive: true })
    const p = (await h.call('projects:add', { name: 'Real', folder })) as { id: string }
    await writeFile(join(folder, 'STATUS.md'), '# Real: Status\n\n## Goal\nx\n## To-dos\n- [ ] one\n')
    await h.call('projects:add-todo', { id: p.id, text: 'two' })
    const list = (await h.call('projects:list')) as { statusFile: { todos: { text: string }[] } }[]
    expect(list[0]?.statusFile.todos.map((t) => t.text)).toEqual(['one', 'two'])
    await expect(h.call('projects:add-todo', { id: 'nope', text: 'x' })).rejects.toThrow(/unknown project/)
    await expect(h.call('projects:add-todo', { id: p.id, text: '  ' })).rejects.toThrow(/invalid request/)
    await expect(h.call('projects:stop', { id: p.id })).resolves.toMatchObject({ ok: false })
  })
})

describe('tito', () => {
  const line = (start: string, end: string, device = 'pc') => JSON.stringify({ device, process: 'code', title: 'x', start, end, idle: false })
  const files: Record<string, string> = {
    'pc/2026-11-26.jsonl': [
      line('2026-11-26T10:00:00+01:00', '2026-11-26T10:05:00+01:00'),
      'not json',
      JSON.stringify({ device: 'pc', process: 'p' }),
      line('2026-11-25T23:00:00+01:00', '2026-11-25T23:30:00+01:00'), // other date: dropped
      line('2026-11-26T08:00:00+01:00', '2026-11-26T09:00:00+01:00'),
    ].join('\n'),
    'laptop/2026-11-26.jsonl': line('2026-11-26T09:00:00+01:00', '2026-11-26T09:30:00+01:00', 'laptop'),
    'pc/2026-11-27.jsonl': line('2026-11-27T09:00:00+01:00', '2026-11-27T09:30:00+01:00'),
  }
  const deps = {
    listDevices: async () => ['pc', 'laptop', '..', 'a/b'],
    read: async (p: string) => files[p.replace(/\\/g, '/').split('/tito/')[1] ?? ''] ?? null,
  }

  it('merges devices, validates, sorts and keeps only the requested date', async () => {
    const out = await titoSegments('/data', '2026-11-26', deps.listDevices, deps.read)
    expect(out.map((s) => s.start)).toEqual(['2026-11-26T08:00:00+01:00', '2026-11-26T09:00:00+01:00', '2026-11-26T10:00:00+01:00'])
  })

  it('wires state/pause/resume/segments and validates the date', async () => {
    const h = harness()
    let state = 'running'
    registerTito({
      handle: h.handle,
      dataRoot: '/data',
      tito: { state: () => state as never, pause: () => void (state = 'paused'), resume: () => void (state = 'running') },
      ...deps,
    })
    expect(await h.call('tito:state')).toBe('running')
    expect(await h.call('tito:pause')).toBe('paused')
    expect(await h.call('tito:resume')).toBe('running')
    expect(await h.call('tito:segments', { date: '2026-11-27' })).toHaveLength(1)
    await expect(h.call('tito:segments', { date: '../../etc' })).rejects.toThrow(/invalid request/)
    await expect(h.call('tito:segments', { date: '2026-02-30' })).rejects.toThrow(/invalid request/)
    await expect(h.call('tito:segments', { date: '2026-11-26', all: true })).rejects.toThrow(/unrecognized_keys/)
  })
})

describe('history:status', () => {
  it('reports unavailable without a service', async () => {
    const h = harness()
    registerHistoryStatus({ handle: h.handle })
    expect(await h.call('history:status')).toMatchObject({ available: false })
  })

  it('returns the newest backup and caches the integrity result', async () => {
    const h = harness()
    const history = {
      listBackups: vi.fn(async () => [
        { id: 'a', time: '2026-11-24T02:00:00+01:00', sizeBytes: 1 },
        { id: 'b', time: '2026-11-25T02:00:00+01:00', sizeBytes: 2 },
      ]),
      integrityCheck: vi.fn(async () => ({ ok: true, problems: [] })),
    }
    registerHistoryStatus({ handle: h.handle, history: history as never })
    expect(await h.call('history:status')).toMatchObject({ available: true, lastBackup: { id: 'b' }, integrity: { ok: true }, lastCommit: null })
    await h.call('history:status')
    expect(history.integrityCheck).toHaveBeenCalledTimes(1)
  })

  it('reports the last commit from the service', async () => {
    const h = harness()
    const entry = { commit: 'abc123', time: '2026-11-26T10:00:00+01:00', reason: 'Orazio: added Study' }
    const history = {
      listBackups: vi.fn(async () => []),
      integrityCheck: vi.fn(async () => ({ ok: true, problems: [] })),
      lastCommit: vi.fn(async () => entry),
    }
    registerHistoryStatus({ handle: h.handle, history: history as never })
    expect(await h.call('history:status')).toMatchObject({ lastCommit: entry })
  })
})

describe('external (open in browser)', () => {
  it('opens only allow-listed https hosts and registered project origins', async () => {
    const { registerExternal, checkExternalUrl } = await import('../../../src/main/wiring/external')
    const opened: string[] = []
    const h = harness()
    registerExternal({ handle: h.handle, openExternal: async (u) => void opened.push(u), projectUrls: async () => ['http://localhost:5173/app'] })
    expect(h.channels()).toEqual(['shell:open-external'])
    await h.call('shell:open-external', { url: 'https://mail.google.com/mail/u/0/#inbox' })
    await h.call('shell:open-external', { url: 'http://localhost:5173/other' })
    expect(opened).toHaveLength(2)
    for (const url of ['http://mail.google.com/', 'https://evil.example/', 'file:///C:/x', 'javascript:alert(1)', 'http://localhost:9999/', 'https://mail.google.com.evil.com/', 'https://u:p@mail.google.com/', 'nonsense']) {
      await expect(h.call('shell:open-external', { url })).rejects.toThrow(/not one this app opens/)
    }
    await expect(h.call('shell:open-external', {})).rejects.toThrow(/invalid request/)
    expect(opened).toHaveLength(2)
    expect(checkExternalUrl('https://youtu.be/abc', [])).toBe('https://youtu.be/abc')
  })
})

describe('moodle grades-fetch', () => {
  const page = (url: string): string =>
    url.includes('/grade/report/') ? '<table><tr><th class="column-itemname">Exam</th><td class="column-grade">80</td><td class="column-range">0-100</td></tr></table>' : '<div>Grade: exam 100%</div>'
  const setup = async (ai?: { run: () => Promise<unknown> }) => {
    await mkdir(join(env.dir, 'uni', 'WS2026', 'Maths'), { recursive: true })
    await writeFile(join(env.dir, 'uni', 'WS2026', 'Maths', '.moodle.json'), JSON.stringify({ files: {}, courseId: 7 }))
    env.secrets.set('moodle.session', 'MoodleSession=x')
    const h = harness()
    const fetch = (async (url: string) => ({ ok: true, status: 200, headers: new Headers(), text: async () => page(url) })) as never
    registerMoodle({ handle: h.handle, store: env.store, secrets: env.secrets, dataRoot: env.dir, settings: () => migrateSettings(env.store), fetch, ...(ai ? { ai: ai as never } : {}) })
    return h
  }

  it('fills results from the gradebook and weights from the course page through Claude', async () => {
    const ai = { run: async () => ({ ok: true, provider: 'claude', output: '{"parts":[{"name":"Exam","weight":100}]}', durationMs: 1 }) }
    const h = await setup(ai)
    const out = (await h.call('moodle:grades-fetch', { course: 'WS2026/Maths' })) as { components: unknown[] }
    expect(out.components).toEqual([{ id: 'moodle-exam', name: 'Exam', weight: 100, result: { percent: 80, status: 'known' } }])
  })
  it('asks for a sync when the course is not linked, and rejects paths outside uni', async () => {
    const h = await setup()
    await expect(h.call('moodle:grades-fetch', { course: 'WS2026/Other' })).rejects.toThrow(/Run a Moodle sync/)
    await expect(h.call('moodle:grades-fetch', { course: '../x' })).rejects.toThrow()
  })
})
