/** Owner: U4. Runs an interpreted action (FR-AL-41), saves it as a `command` entity (FR-AL-43), keeps one undo. */
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ulid } from 'ulid'
import type { CommandAction } from '../../shared/command'
import { viennaIso } from '../../shared/command'
import { viennaNow, viennaWallClock } from '../../shared/command/vienna'
import type { Block, Command, Milestone, RecurringTask, ThoughtDay, Workout } from '../../shared/types'
import type { DataStore } from '../data/DataStore'
import { KNOWN_APPS, PERSONA_ROUTES, type ExecuteRequest, type ExecuteResponse, type PendingCommand, type UndoResponse } from './contract'
import { describeAction } from './describe'
import { fuzzyFind, norm } from './match'

export const MAX_THOUGHTS_PER_DAY = 3

export interface ExecuteDeps {
  store: DataStore
  dataRoot: string
  device: string
  now: () => Date
  projects: {
    list(): Promise<{ id: string; name: string }[]>
    /** Appends the to-do; resolves to an undo function (false = the file changed since, nothing touched). */
    addTodo(id: string, text: string): Promise<() => Promise<boolean>>
  }
  games: { list(): Promise<{ id: string; name: string }[]>; launch(id: string): Promise<void> }
  /** Starts a fixed-list app by executable name. */
  openApp(exe: string): Promise<void>
  /** Shows the main window on a hash route (`fabio`, `search?q=...`). */
  openRoute(route: string): void
}

type Outcome = { ok: boolean; message: string; undo?: () => Promise<void>; touched?: boolean }

const fail = (message: string): Outcome => ({ ok: false, message })

function slug(text: string): string {
  return norm(text).replace(/ /g, '-').slice(0, 40) || 'note'
}

export class CommandExecutor {
  private last: { commandId: string; undo: () => Promise<void> } | null = null

  constructor(private readonly deps: ExecuteDeps) {}

  async execute(req: ExecuteRequest): Promise<ExecuteResponse> {
    const { action } = req
    let outcome: Outcome
    try {
      outcome = await this.run(action)
    } catch (e) {
      outcome = fail(e instanceof Error ? e.message.slice(0, 160) : 'Something went wrong')
    }
    const commandId = await this.save(req, outcome).catch(() => null)
    if (outcome.ok && outcome.undo && commandId) this.last = { commandId, undo: outcome.undo }
    return { ok: outcome.ok, message: outcome.message, commandId, undoable: outcome.ok && outcome.undo !== undefined }
  }

  async undo(): Promise<UndoResponse> {
    const last = this.last
    if (!last) return { ok: false, message: 'Nothing to undo' }
    this.last = null
    try {
      await last.undo()
    } catch {
      return { ok: false, message: 'Could not undo that' }
    }
    const saved = await this.deps.store.read('command', last.commandId)
    if (saved) {
      await this.deps.store.write({ frontmatter: { ...saved.frontmatter, updated: this.deps.now().toISOString(), result: 'undone' }, body: saved.body })
    }
    return { ok: true, message: 'Undone' }
  }

  async pending(): Promise<PendingCommand[]> {
    const all = await this.deps.store.list('command', { where: { result: 'pending' } })
    return all
      .filter((f) => f.frontmatter.result === 'pending')
      .sort((a, b) => a.frontmatter.created.localeCompare(b.frontmatter.created))
      .map((f) => ({ id: f.frontmatter.id, raw: f.frontmatter.raw }))
  }

  async dismiss(id: string): Promise<void> {
    const file = await this.deps.store.read('command', id)
    if (!file || file.frontmatter.result !== 'pending') return
    await this.deps.store.write({ frontmatter: { ...file.frontmatter, updated: this.deps.now().toISOString(), result: 'dismissed' }, body: file.body })
  }

  private async save(req: ExecuteRequest, outcome: Outcome): Promise<string> {
    const { store, device, now } = this.deps
    const stamp = now().toISOString()
    const result = outcome.ok ? outcome.message : `failed: ${outcome.message}`
    const interpreted = req.action as unknown as Record<string, unknown>
    if (req.pendingId) {
      const file = await store.read('command', req.pendingId)
      if (file) {
        await store.write({ frontmatter: { ...file.frontmatter, updated: stamp, interpreted, result }, body: file.body })
        return file.frontmatter.id
      }
    }
    const frontmatter: Command = { id: ulid(), type: 'command', created: stamp, updated: stamp, device, raw: req.raw, interpreted, result }
    await store.write({ frontmatter, body: '' })
    return frontmatter.id
  }

  private base(type: string): { id: string; created: string; updated: string; device: string; type: string } {
    const stamp = this.deps.now().toISOString()
    return { id: ulid(), type, created: stamp, updated: stamp, device: this.deps.device }
  }

  private async run(action: CommandAction): Promise<Outcome> {
    switch (action.action) {
      case 'create-block': return this.createBlock(action)
      case 'create-milestone': return this.createMilestone(action)
      case 'create-recurring': return this.createRecurring(action)
      case 'add-thought': return this.addThought(action.text)
      case 'add-todo': return this.addTodo(action.project, action.text)
      case 'open': return this.open(action.target)
      case 'add-to-umberto': return this.addToUmberto(action.text)
      case 'log-workout': return this.logWorkout(action)
      case 'search':
        this.deps.openRoute(`search?q=${encodeURIComponent(action.query)}`)
        return { ok: true, message: `Searching for ${action.query}` }
      case 'unknown':
        return fail('I did not understand that')
    }
  }

  private deleteLater(type: 'block' | 'milestone' | 'recurring-task' | 'workout', id: string): () => Promise<void> {
    return async () => {
      await this.deps.store.delete(type, id)
    }
  }

  private async createBlock(a: Extract<CommandAction, { action: 'create-block' }>): Promise<Outcome> {
    const startMs = Date.parse(a.start)
    const endMs = a.end !== undefined ? Date.parse(a.end) : startMs + (a.durationMin ?? 60) * 60_000
    const wall = viennaWallClock(endMs)
    const frontmatter: Block = {
      ...this.base('block'),
      type: 'block',
      title: a.title,
      start: a.start,
      end: viennaIso(wall.date, wall.time),
      kind: a.kind ?? 'other',
      outdoor: false,
      source: 'manual',
      status: 'planned',
      ...(a.goal ? { goal: a.goal } : {}),
    }
    await this.deps.store.write({ frontmatter, body: '' })
    return { ok: true, message: `Block saved: ${describeAction(a, this.deps.now())}`.replace('New block: ', ''), undo: this.deleteLater('block', frontmatter.id) }
  }

  private async createMilestone(a: Extract<CommandAction, { action: 'create-milestone' }>): Promise<Outcome> {
    const frontmatter: Milestone = { ...this.base('milestone'), type: 'milestone', title: a.title, date: a.date }
    await this.deps.store.write({ frontmatter, body: '' })
    return { ok: true, message: `Milestone saved: ${a.title}`, undo: this.deleteLater('milestone', frontmatter.id) }
  }

  private async createRecurring(a: Extract<CommandAction, { action: 'create-recurring' }>): Promise<Outcome> {
    const frontmatter: RecurringTask = {
      ...this.base('recurring-task'),
      type: 'recurring-task',
      title: a.title,
      interval: { unit: a.every.unit, n: a.every.n },
      lastReset: this.deps.now().toISOString(),
    }
    await this.deps.store.write({ frontmatter, body: '' })
    return { ok: true, message: `Recurring task saved: ${a.title}`, undo: this.deleteLater('recurring-task', frontmatter.id) }
  }

  private async addThought(text: string): Promise<Outcome> {
    const { store, now } = this.deps
    const date = viennaNow(now()).date
    const day = (await store.list('thought', { from: date, to: date })).find((f) => f.frontmatter.date === date)
    if (!day) {
      const frontmatter: ThoughtDay = { ...this.base('thought'), type: 'thought', date, thoughts: [text] }
      await store.write({ frontmatter, body: '' })
      return { ok: true, message: 'Thought saved', undo: async () => void (await store.delete('thought', frontmatter.id)) }
    }
    const before = day.frontmatter.thoughts
    if (before.length >= MAX_THOUGHTS_PER_DAY) {
      return fail('Three thoughts are enough for one day. This one is not saved; it can wait until tomorrow.')
    }
    await store.write({ frontmatter: { ...day.frontmatter, updated: now().toISOString(), thoughts: [...before, text] }, body: day.body })
    return {
      ok: true,
      message: 'Thought saved',
      undo: async () => {
        const current = await store.read('thought', day.frontmatter.id)
        if (current) await store.write({ frontmatter: { ...current.frontmatter, updated: now().toISOString(), thoughts: before }, body: current.body })
      },
    }
  }

  private async addTodo(project: string, text: string): Promise<Outcome> {
    const found = fuzzyFind(project, await this.deps.projects.list())
    if (found.kind === 'none') return fail(`No project called ${project}`)
    if (found.kind === 'ambiguous') return fail(`More than one project fits ${project}: ${found.names.join(', ')}`)
    const undo = await this.deps.projects.addTodo(found.item.id, text)
    return { ok: true, message: `To-do added to ${found.item.name}`, undo: async () => void (await undo()) }
  }

  private async open(target: string): Promise<Outcome> {
    const { deps } = this
    const key = norm(target)
    const route = PERSONA_ROUTES[key]
    if (route !== undefined) {
      deps.openRoute(route)
      return { ok: true, message: `Opened ${target}` }
    }
    const project = fuzzyFind(target, await deps.projects.list())
    if (project.kind === 'found') {
      deps.openRoute('fabio')
      return { ok: true, message: `Opened ${project.item.name} in Fabio` }
    }
    const game = fuzzyFind(target, await deps.games.list())
    if (game.kind === 'found') {
      await deps.games.launch(game.item.id)
      return { ok: true, message: `Starting ${game.item.name}` }
    }
    const exe = KNOWN_APPS[key]
    if (exe !== undefined) {
      await deps.openApp(exe)
      return { ok: true, message: `Opened ${target}` }
    }
    if (project.kind === 'ambiguous') return fail(`More than one project fits ${target}: ${project.names.join(', ')}`)
    return fail(`Nothing called ${target} to open`)
  }

  private async addToUmberto(text: string): Promise<Outcome> {
    const dir = join(this.deps.dataRoot, 'uni', 'inbox')
    await mkdir(dir, { recursive: true })
    const day = viennaNow(this.deps.now()).date
    const taken = new Set(await readdir(dir))
    let name = `${day}-${slug(text)}.md`
    for (let i = 2; taken.has(name); i++) name = `${day}-${slug(text)}-${i}.md`
    const path = join(dir, name)
    await writeFile(path, `${text.trim()}\n`, { encoding: 'utf8', flag: 'wx' })
    return { ok: true, message: 'Added to the Umberto inbox', undo: () => rm(path, { force: true }) }
  }

  private async logWorkout(a: Extract<CommandAction, { action: 'log-workout' }>): Promise<Outcome> {
    const splits = a.splits ?? []
    const seconds = splits.reduce((sum, s) => sum + s.durationSec, 0)
    const frontmatter: Workout = {
      ...this.base('workout'),
      type: 'workout',
      sport: a.sport,
      title: a.title ?? (a.sport === 'lifting' ? 'Lifting' : 'Run'),
      start: this.deps.now().toISOString(),
      ...(seconds > 0 ? { durationMin: Math.max(1, Math.round(seconds / 60)) } : {}),
      sets: a.sets ?? [],
      splits,
      private: true,
    }
    await this.deps.store.write({ frontmatter, body: '' })
    return { ok: true, message: 'Workout logged', undo: this.deleteLater('workout', frontmatter.id) }
  }
}
