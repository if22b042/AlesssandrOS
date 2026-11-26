import { stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import type { AiLayer } from '../ai/AiLayer'
import {
  applyHook,
  buildGraph,
  defaultClaudeHome,
  deleteDecision,
  listDecisions,
  parseWhatWouldHappen,
  proposeHook,
  saveDecision,
  scanSetup,
  scanUsage,
  whatWouldHappenPrompt,
  type DecisionStore,
  type SplitTokens,
  type Tokens,
} from '../claudio'
import { emptyTokens } from '../claudio/usage'
import { isAbsoluteFolder, nodeExecFile, ProjectRegistry, REGISTRY_FILE, startClaude, type ExecFileLike } from '../projects'
import type { ClaudioSessionUsage, ClaudioSetupResponse, ClaudioUsageResponse } from './types'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from './util'

const BACKUP_DIR = 'claudio-backups'
const TASK_MAX = 2000
const TASK_MARK = '\u0000TASK\u0000'

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
const pathSchema = z.string().min(1).max(1000)
const decisionSchema = z.strictObject({
  id: idSchema.optional(),
  when: z.string().trim().min(1).max(500),
  action: z.string().trim().min(1).max(500),
})
const setupSchema = z.strictObject({ project: pathSchema.optional() }).optional()
const usageSchema = z.strictObject({ from: dateSchema, to: dateSchema })
const scopeSchema = z.strictObject({ scope: pathSchema })
const saveSchema = z.strictObject({ scope: pathSchema, decision: decisionSchema })
const deleteSchema = z.strictObject({ scope: pathSchema, id: idSchema })
const proposeSchema = z.strictObject({ decisionId: idSchema, scope: pathSchema })
const applySchema = z.strictObject({
  patch: z.strictObject({
    file: pathSchema,
    decisionId: idSchema,
    json: z.strictObject({ hooks: z.record(z.string().max(100), z.array(z.unknown()).max(20)) }),
  }),
  token: z.string().min(1).max(200),
})
const wwhSchema = z.strictObject({ task: z.string().trim().min(1).max(TASK_MAX), project: pathSchema.optional() })
const startSchema = z.strictObject({ folder: pathSchema })

export interface ClaudioDeps {
  handle: Handle
  dataRoot: string
  userDataDir: string
  /** `~/.claude/projects` (read-only usage scan). */
  claudeProjectsRoot: string
  /** `~/.claude`; tests pass a temp folder. */
  claudeHome?: string
  ai: Pick<AiLayer, 'run'>
  execFile?: ExecFileLike
  now?: () => Date
  /** Directory check, injectable for tests. */
  isDirectory?: (path: string) => Promise<boolean>
  /** File check, injectable for tests. */
  isFile?: (path: string) => Promise<boolean>
}

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

const nodeIsDir = (p: string): Promise<boolean> => stat(p).then((s) => s.isDirectory(), () => false)
const nodeIsFile = (p: string): Promise<boolean> => stat(p).then((s) => s.isFile(), () => false)

function addTokens(into: Tokens, from: Tokens): void {
  into.input += from.input
  into.output += from.output
  into.cacheCreation += from.cacheCreation
  into.cacheRead += from.cacheRead
  into.messages += from.messages
}
const sum = (t: Tokens): number => t.input + t.output + t.cacheCreation + t.cacheRead
const emptySplit = (): SplitTokens => ({ foreground: emptyTokens(), background: emptyTokens() })

export function registerClaudio(deps: ClaudioDeps): void {
  const { handle } = deps
  const claudeHome = deps.claudeHome ?? defaultClaudeHome()
  const execFile = deps.execFile ?? nodeExecFile
  const isDirectory = deps.isDirectory ?? nodeIsDir
  const isFile = deps.isFile ?? nodeIsFile
  const registryPath = join(deps.dataRoot, REGISTRY_FILE)
  const registry = new ProjectRegistry({
    read: () => readFileOrNull(registryPath),
    write: (text) => writeFileAtomic(registryPath, text),
    folderExists: isDirectory,
  })
  const store: DecisionStore = {
    claudeHome,
    backupDir: join(deps.userDataDir, BACKUP_DIR),
    ...(deps.now ? { now: deps.now } : {}),
  }

  /** A folder is acceptable when it is a registered Fabio project or an existing absolute folder. */
  async function folder(channel: string, raw: string, requireClaudeMd: boolean): Promise<string> {
    if (!isAbsoluteFolder(raw) || [...raw].some((c) => c.charCodeAt(0) < 32 || c === '"')) throw new Error(`${channel}: invalid folder`)
    if (!(await isDirectory(raw))) throw new Error(`${channel}: folder does not exist`)
    const registered = (await registry.list()).find((p) => norm(p.folder) === norm(raw))
    if (registered) return registered.folder
    if (requireClaudeMd && !(await isFile(join(raw, 'CLAUDE.md')))) throw new Error(`${channel}: not a registered project and has no CLAUDE.md`)
    return raw
  }
  async function scopeOf(channel: string, raw: string): Promise<string> {
    return raw === 'global' ? raw : folder(channel, raw, true)
  }

  async function setup(project?: string): Promise<ClaudioSetupResponse> {
    const scan = await scanSetup({ claudeHome, ...(project ? { projectDir: project } : {}) })
    return {
      claudeHome: scan.claudeHome,
      ...(scan.projectDir !== undefined ? { projectDir: scan.projectDir } : {}),
      claudeMds: scan.claudeMds,
      skills: scan.skills.map(({ body: _body, ...rest }) => rest),
      agents: scan.agents.map(({ body: _body, ...rest }) => rest),
      hooks: scan.hooks,
      graph: buildGraph(scan, project ? 'project' : 'global'),
    }
  }

  handle(CHANNELS.claudio.setup, async (payload) => {
    const parsed = parsePayload(CHANNELS.claudio.setup, setupSchema, payload)
    const project = parsed?.project !== undefined ? await folder(CHANNELS.claudio.setup, parsed.project, false) : undefined
    return setup(project)
  })

  handle(CHANNELS.claudio.usage, async (payload): Promise<ClaudioUsageResponse> => {
    const { from, to } = parsePayload(CHANNELS.claudio.usage, usageSchema, payload)
    if (from > to) throw new Error(`${CHANNELS.claudio.usage}: invalid request (from after to)`)
    const usage = await scanUsage(deps.claudeProjectsRoot)
    const total = emptySplit()
    const byDay: Record<string, SplitTokens> = {}
    const byProject: Record<string, SplitTokens> = {}
    const sessions: ClaudioSessionUsage[] = []
    for (const s of usage.sessions) {
      const side = s.background ? 'background' : 'foreground'
      const totals = emptyTokens()
      const days: Record<string, Tokens> = {}
      for (const [day, t] of Object.entries(s.byDay)) {
        if (day < from || day > to) continue
        addTokens(totals, t)
        days[day] = t
        addTokens((byDay[day] ??= emptySplit())[side], t)
        addTokens((byProject[s.project] ??= emptySplit())[side], t)
        addTokens(total[side], t)
      }
      if (totals.messages === 0 && sum(totals) === 0) continue
      sessions.push({ id: s.id, cwd: s.cwd, project: s.project, background: s.background, totals, byDay: days })
    }
    const all = sum(total.foreground) + sum(total.background)
    return { from, to, total, byDay, byProject, sessions, backgroundShare: all === 0 ? 0 : sum(total.background) / all }
  })

  handle(CHANNELS.claudio.decisions, async (payload) => {
    const { scope } = parsePayload(CHANNELS.claudio.decisions, scopeSchema, payload)
    return listDecisions(store, await scopeOf(CHANNELS.claudio.decisions, scope))
  })
  handle(CHANNELS.claudio.decisionSave, async (payload) => {
    const { scope, decision } = parsePayload(CHANNELS.claudio.decisionSave, saveSchema, payload)
    const checked = await scopeOf(CHANNELS.claudio.decisionSave, scope)
    return saveDecision(store, { ...decision, scope: checked })
  })
  handle(CHANNELS.claudio.decisionDelete, async (payload) => {
    const { scope, id } = parsePayload(CHANNELS.claudio.decisionDelete, deleteSchema, payload)
    await deleteDecision(store, await scopeOf(CHANNELS.claudio.decisionDelete, scope), id)
  })

  handle(CHANNELS.claudio.hookPropose, async (payload) => {
    const { decisionId, scope } = parsePayload(CHANNELS.claudio.hookPropose, proposeSchema, payload)
    const checked = await scopeOf(CHANNELS.claudio.hookPropose, scope)
    const decision = (await listDecisions(store, checked)).find((d) => d.id === decisionId)
    if (!decision) throw new Error(`${CHANNELS.claudio.hookPropose}: unknown decision`)
    return proposeHook(decision, { claudeHome })
  })
  handle(CHANNELS.claudio.hookApply, async (payload) => {
    const { patch, token } = parsePayload(CHANNELS.claudio.hookApply, applySchema, payload)
    // The token only matches a patch that `hook-propose` produced in this run; applyHook re-checks the file name.
    return applyHook(patch, token, { backupDir: store.backupDir, ...(deps.now ? { now: deps.now } : {}) })
  })

  handle(CHANNELS.claudio.whatWouldHappen, async (payload) => {
    const { task, project } = parsePayload(CHANNELS.claudio.whatWouldHappen, wwhSchema, payload)
    const dir = project !== undefined ? await folder(CHANNELS.claudio.whatWouldHappen, project, false) : undefined
    const scan = await scanSetup({ claudeHome, ...(dir ? { projectDir: dir } : {}) })
    const graph = buildGraph(scan, dir ? 'project' : 'global')
    const [head = '', tail = ''] = whatWouldHappenPrompt(TASK_MARK, graph).split(TASK_MARK)
    const result = await deps.ai.run({
      task: 'what-would-happen',
      input: [
        { source: 'code', text: head },
        { source: 'instruction', text: task },
        { source: 'instruction', text: tail },
      ],
    })
    if (!result.ok || result.output === undefined) {
      throw new Error(`${CHANNELS.claudio.whatWouldHappen}: ${result.queued ? 'queued for a later retry' : (result.error ?? 'no answer')}`.slice(0, 200))
    }
    return parseWhatWouldHappen(result.output, graph)
  })

  handle(CHANNELS.claudio.start, async (payload) => {
    const { folder: raw } = parsePayload(CHANNELS.claudio.start, startSchema, payload)
    const dir = await folder(CHANNELS.claudio.start, raw, false)
    return startClaude({ id: 'claudio', name: basename(dir) || dir, folder: dir }, execFile)
  })
}
