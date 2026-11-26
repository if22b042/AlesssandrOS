import { mkdir, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { withConfidence, type CommandAction, type CommandBody } from '../../../src/shared/command'
import { describeAction } from '../../../src/main/command/describe'
import { CommandExecutor, type ExecuteDeps } from '../../../src/main/command/execute'
import { interpret } from '../../../src/main/command/interpret'
import { registerCommand } from '../../../src/main/command'
import { fuzzyFind } from '../../../src/main/command/match'
import { harness, tmpEnv, type Tmp } from '../wiring/helpers'

const NOW = new Date('2026-11-26T10:00:00Z') // Thursday 11:00 Vienna

const act = (body: CommandBody, confidence = 0.95, source: 'fast' | 'model' = 'fast'): CommandAction => withConfidence(body, confidence, source)

let env: Tmp
let routes: string[]
let todos: { id: string; text: string }[]
let launched: string[]
let apps: string[]
let todoUndoOk: boolean

function deps(): ExecuteDeps {
  return {
    store: env.store,
    dataRoot: join(env.dir, 'data'),
    device: 'test-pc',
    now: () => NOW,
    projects: {
      list: async () => [{ id: 'p1', name: 'Carmine' }, { id: 'p2', name: 'Oracolo' }, { id: 'p3', name: 'Oracle Notes' }],
      addTodo: async (id, text) => {
        todos.push({ id, text })
        return async () => {
          todos.pop()
          return todoUndoOk
        }
      },
    },
    games: { list: async () => [{ id: 'g1', name: 'Hades' }], launch: async (id) => void launched.push(id) },
    openApp: async (exe) => void apps.push(exe),
    openRoute: (r) => void routes.push(r),
  }
}

beforeEach(async () => {
  env = await tmpEnv()
  routes = []
  todos = []
  launched = []
  apps = []
  todoUndoOk = true
})
afterEach(() => env.cleanup())

describe('interpret: path selection', () => {
  it('uses the fast parser and never calls the model for explicit syntax', async () => {
    const run = vi.fn()
    const r = await interpret('todo Carmine: add rest timer', { ai: { run }, now: () => NOW })
    expect(run).not.toHaveBeenCalled()
    expect(r.source).toBe('fast')
    expect(r.items).toHaveLength(1)
    expect(r.items[0]?.action.action).toBe('add-todo')
    expect(r.items[0]?.confirm).toBe(false)
  })

  it('falls back to the local model, tagged as private command input', async () => {
    const run = vi.fn().mockResolvedValue({
      ok: true,
      provider: 'local',
      durationMs: 5,
      output: '{"action":"create-block","title":"Run 6 km","start":"tomorrow 07:00","durationMin":60,"confidence":0.9}',
    })
    const r = await interpret('lauf 6 km morgen früh um 7', { ai: { run }, now: () => NOW })
    expect(run).toHaveBeenCalledTimes(1)
    const req = run.mock.calls[0]?.[0] as { task: string; input: { source: string }[] }
    expect(req.task).toBe('command-parse')
    expect(req.input.every((p) => p.source === 'command')).toBe(true)
    expect(r.source).toBe('model')
    expect(r.items[0]?.action.action).toBe('create-block')
    expect(r.items[0]?.confirm).toBe(true)
    expect(r.items[0]?.summary).toBe('New block: Run 6 km, tomorrow 07:00–08:00')
    // Tab alternatives: thought and search.
    expect(r.items.map((i) => i.action.action)).toEqual(['create-block', 'add-thought', 'search'])
  })

  it('reports offline when the model is unreachable', async () => {
    const run = vi.fn().mockResolvedValue({ ok: false, provider: 'local', durationMs: 1, queued: true })
    const r = await interpret('something vague', { ai: { run }, now: () => NOW })
    expect(r.offline).toBe(true)
    expect(r.items[0]?.action.action).toBe('unknown')
  })

  it('treats a throwing model as offline', async () => {
    const r = await interpret('something vague', { ai: { run: () => Promise.reject(new Error('x')) }, now: () => NOW })
    expect(r.offline).toBe(true)
  })
})

describe('fuzzy project match', () => {
  const projects = [{ name: 'Carmine' }, { name: 'Oracolo' }, { name: 'Oracle Notes' }]
  it('finds exact, prefix and typo matches', () => {
    expect(fuzzyFind('carmine', projects)).toEqual({ kind: 'found', item: projects[0] })
    expect(fuzzyFind('carm', projects)).toEqual({ kind: 'found', item: projects[0] })
    expect(fuzzyFind('Carmin3', projects)).toEqual({ kind: 'found', item: projects[0] })
    expect(fuzzyFind('Oracolo', projects)).toEqual({ kind: 'found', item: projects[1] })
  })
  it('refuses to guess between equal matches or unknown names', () => {
    expect(fuzzyFind('orac', projects).kind).toBe('ambiguous')
    expect(fuzzyFind('zebra', projects).kind).toBe('none')
  })
})

describe('execute', () => {
  it('create-block saves a planned manual block, with a default hour and undo', async () => {
    const ex = new CommandExecutor(deps())
    const r = await ex.execute({
      raw: 'run tomorrow 7',
      action: act({ action: 'create-block', title: 'Run', start: '2026-11-27T07:00:00+01:00', kind: 'training' }),
    })
    expect(r).toMatchObject({ ok: true, undoable: true })
    const [block] = await env.store.list('block')
    expect(block?.frontmatter).toMatchObject({ title: 'Run', start: '2026-11-27T07:00:00+01:00', end: '2026-11-27T08:00:00+01:00', status: 'planned', source: 'manual', kind: 'training' })
    expect(await ex.undo()).toMatchObject({ ok: true })
    expect(await env.store.list('block')).toHaveLength(0)
    expect((await env.store.list('command'))[0]?.frontmatter.result).toBe('undone')
  })

  it('create-block honours end and durationMin', async () => {
    const ex = new CommandExecutor(deps())
    await ex.execute({ raw: 'a', action: act({ action: 'create-block', title: 'A', start: '2026-11-27T14:30:00+01:00', end: '2026-11-27T15:15:00+01:00' }) })
    await ex.execute({ raw: 'b', action: act({ action: 'create-block', title: 'B', start: '2026-11-27T16:00:00+01:00', durationMin: 30 }) })
    const ends = (await env.store.list('block')).map((b) => `${b.frontmatter.title}:${b.frontmatter.end}`).sort()
    expect(ends).toEqual(['A:2026-11-27T15:15:00+01:00', 'B:2026-11-27T16:30:00+01:00'])
  })

  it('create-milestone and create-recurring', async () => {
    const ex = new CommandExecutor(deps())
    await ex.execute({ raw: 'm', action: act({ action: 'create-milestone', title: 'Abgabe', date: '2026-12-15' }) })
    await ex.execute({ raw: 'r', action: act({ action: 'create-recurring', title: 'Water plants', every: { n: 3, unit: 'days' } }) })
    expect((await env.store.list('milestone'))[0]?.frontmatter).toMatchObject({ title: 'Abgabe', date: '2026-12-15' })
    expect((await env.store.list('recurring-task'))[0]?.frontmatter).toMatchObject({ title: 'Water plants', interval: { unit: 'days', n: 3 } })
  })

  it('add-thought appends to today, stops calmly after three, undo restores', async () => {
    const ex = new CommandExecutor(deps())
    const add = (t: string) => ex.execute({ raw: `thought: ${t}`, action: act({ action: 'add-thought', text: t }) })
    expect((await add('one')).ok).toBe(true)
    expect((await add('two')).ok).toBe(true)
    expect((await add('three')).ok).toBe(true)
    const fourth = await add('four')
    expect(fourth.ok).toBe(false)
    expect(fourth.message).toMatch(/Three thoughts are enough/)
    expect(fourth.undoable).toBe(false)
    const days = await env.store.list('thought')
    expect(days).toHaveLength(1)
    expect(days[0]?.frontmatter).toMatchObject({ date: '2026-11-26', thoughts: ['one', 'two', 'three'] })
    await ex.undo() // the third was the last undoable command
    expect((await env.store.list('thought'))[0]?.frontmatter.thoughts).toEqual(['one', 'two'])
  })

  it('add-todo goes to the fuzzy-matched project and undo reverts it', async () => {
    const ex = new CommandExecutor(deps())
    const r = await ex.execute({ raw: 'todo carmin: rest timer', action: act({ action: 'add-todo', project: 'carmin', text: 'rest timer' }) })
    expect(r).toMatchObject({ ok: true, message: 'To-do added to Carmine' })
    expect(todos).toEqual([{ id: 'p1', text: 'rest timer' }])
    await ex.undo()
    expect(todos).toEqual([])
  })

  it('add-todo says so when the project is unknown or ambiguous', async () => {
    const ex = new CommandExecutor(deps())
    expect((await ex.execute({ raw: 'x', action: act({ action: 'add-todo', project: 'Zebra', text: 't' }) })).message).toMatch(/No project called Zebra/)
    expect((await ex.execute({ raw: 'x', action: act({ action: 'add-todo', project: 'orac', text: 't' }) })).message).toMatch(/More than one/)
    expect(todos).toEqual([])
    // Failed commands are still saved with their result.
    expect((await env.store.list('command')).every((c) => String(c.frontmatter.result).startsWith('failed'))).toBe(true)
  })

  it('open: persona route, project, game, known app, unknown', async () => {
    const ex = new CommandExecutor(deps())
    const open = (target: string) => ex.execute({ raw: `open ${target}`, action: act({ action: 'open', target }) })
    expect((await open('Orazio')).ok).toBe(true)
    expect((await open('kalender')).ok).toBe(true)
    expect((await open('Oracolo')).message).toBe('Opened Oracolo in Fabio')
    expect((await open('hades')).message).toBe('Starting Hades')
    expect((await open('calculator')).ok).toBe(true)
    const none = await open('nonsense thing')
    expect(none.ok).toBe(false)
    expect(routes).toEqual(['orazio', 'orazio', 'fabio'])
    expect(launched).toEqual(['g1'])
    expect(apps).toEqual(['calc.exe'])
    expect((await open('Orazio')).undoable).toBe(false)
  })

  it('add-to-umberto writes a note under uni/inbox and undo removes it', async () => {
    const ex = new CommandExecutor(deps())
    const raw = 'chapter 4 of analysis'
    const first = await ex.execute({ raw, action: act({ action: 'add-to-umberto', text: raw }) })
    await ex.execute({ raw, action: act({ action: 'add-to-umberto', text: raw }) })
    const dir = join(env.dir, 'data', 'uni', 'inbox')
    const names = (await readdir(dir)).sort()
    expect(names).toEqual(['2026-11-26-chapter-4-of-analysis-2.md', '2026-11-26-chapter-4-of-analysis.md'])
    expect(await readFile(join(dir, names[1] as string), 'utf8')).toBe('chapter 4 of analysis\n')
    expect(first.undoable).toBe(true)
    await ex.undo()
    expect(await readdir(dir)).toHaveLength(1)
  })

  it('log-workout saves a private workout entity', async () => {
    const ex = new CommandExecutor(deps())
    await ex.execute({
      raw: 'squat 2x8 100kg',
      action: act({ action: 'log-workout', sport: 'lifting', sets: [{ exercise: 'Squat', reps: 8, weightKg: 100 }, { exercise: 'Squat', reps: 8, weightKg: 100 }] }, 0.92),
    })
    await ex.execute({ raw: 'run', action: act({ action: 'log-workout', sport: 'running', splits: [{ distanceKm: 5, durationSec: 1500 }] }) })
    const all = await env.store.list('workout')
    expect(all).toHaveLength(2)
    const lift = all.find((w) => w.frontmatter.sport === 'lifting')
    expect(lift?.frontmatter).toMatchObject({ private: true, title: 'Lifting' })
    expect(lift?.frontmatter.sets).toHaveLength(2)
    expect(all.find((w) => w.frontmatter.sport === 'running')?.frontmatter.durationMin).toBe(25)
  })

  it('search opens the search route with an encoded query', async () => {
    const ex = new CommandExecutor(deps())
    const r = await ex.execute({ raw: 'search run km', action: act({ action: 'search', query: 'run km & more' }) })
    expect(r.ok).toBe(true)
    expect(routes).toEqual(['search?q=run%20km%20%26%20more'])
  })

  it('unknown does nothing but is still recorded', async () => {
    const ex = new CommandExecutor(deps())
    const r = await ex.execute({ raw: 'hmm', action: { action: 'unknown', confidence: 0, needsConfirmation: true } })
    expect(r.ok).toBe(false)
    expect((await env.store.list('command'))[0]?.frontmatter.raw).toBe('hmm')
  })

  it('saves every command as a command entity with raw, interpreted and result', async () => {
    const ex = new CommandExecutor(deps())
    const r = await ex.execute({ raw: 'thought: walks help', action: act({ action: 'add-thought', text: 'walks help' }) })
    const saved = await env.store.read('command', r.commandId as string)
    expect(saved?.frontmatter).toMatchObject({ raw: 'thought: walks help', result: 'Thought saved', interpreted: { action: 'add-thought' } })
  })

  it('undo with nothing to undo, and only the last command is undoable', async () => {
    const ex = new CommandExecutor(deps())
    expect((await ex.undo()).ok).toBe(false)
    await ex.execute({ raw: 'a', action: act({ action: 'create-milestone', title: 'A', date: '2026-12-01' }) })
    await ex.execute({ raw: 'b', action: act({ action: 'create-milestone', title: 'B', date: '2026-12-02' }) })
    await ex.undo()
    expect((await env.store.list('milestone')).map((m) => m.frontmatter.title)).toEqual(['A'])
    expect((await ex.undo()).ok).toBe(false)
  })
})

describe('pending mail-to-self commands', () => {
  async function queue(raw: string, result = 'pending'): Promise<string> {
    const id = '01JD0000000000000000000000'.slice(0, 20) + String(Math.random()).slice(2, 8).padEnd(6, '0')
    const stamp = new Date(NOW.getTime() + Math.floor(Math.random() * 1000)).toISOString()
    await env.store.write({ frontmatter: { id: id.toUpperCase().replace(/[ILOU]/g, '1'), type: 'command', created: stamp, updated: stamp, device: 'test-pc', raw, result }, body: '' })
    return id.toUpperCase().replace(/[ILOU]/g, '1')
  }

  it('lists only pending ones; dismiss and run clear them', async () => {
    const ex = new CommandExecutor(deps())
    const a = await queue('thought: from mail')
    const b = await queue('todo Carmine: from mail too')
    await queue('old one', 'Thought saved')
    expect((await ex.pending()).map((p) => p.raw).sort()).toEqual(['thought: from mail', 'todo Carmine: from mail too'])

    await ex.dismiss(a)
    expect((await ex.pending()).map((p) => p.id)).toEqual([b])
    expect((await env.store.read('command', a))?.frontmatter.result).toBe('dismissed')

    const r = await ex.execute({ raw: 'todo Carmine: from mail too', pendingId: b, action: act({ action: 'add-todo', project: 'Carmine', text: 'from mail too' }) })
    expect(r.commandId).toBe(b)
    expect(await ex.pending()).toEqual([])
    expect((await env.store.list('command')).length).toBe(3) // updated in place, no new entity
  })
})

describe('IPC registration', () => {
  it('registers the command channels and validates payloads', async () => {
    const h = harness()
    const hidden = vi.fn()
    const resized = vi.fn()
    registerCommand({ ...deps(), handle: h.handle, ai: { run: vi.fn() }, hide: hidden, resize: resized })
    expect(h.channels().sort()).toEqual(['command:dismiss', 'command:execute', 'command:hide', 'command:interpret', 'command:pending', 'command:resize', 'command:undo'])
    await expect(h.call('command:interpret', { text: '' })).rejects.toThrow(/invalid request/)
    await expect(h.call('command:execute', { action: { action: 'open' }, raw: 'x' })).rejects.toThrow(/invalid request/)
    await h.call('command:hide')
    await h.call('command:resize', { height: 200 })
    expect(hidden).toHaveBeenCalled()
    expect(resized).toHaveBeenCalledWith(200)
    const interpreted = (await h.call('command:interpret', { text: 'open orazio' })) as { source: string }
    expect(interpreted.source).toBe('fast')
    await mkdir(join(env.dir, 'x'), { recursive: true })
  })
})

describe('describeAction', () => {
  it('reads plainly', () => {
    expect(describeAction(act({ action: 'create-milestone', title: 'Abgabe', date: '2026-12-15' }), NOW)).toBe('New milestone: Abgabe, Tue 15 Dec')
    expect(describeAction(act({ action: 'create-recurring', title: 'Water', every: { n: 1, unit: 'weeks' } }), NOW)).toBe('New recurring task: Water, every week')
    expect(describeAction(act({ action: 'open', target: 'Oracolo' }), NOW)).toBe('Open Oracolo')
  })
})
