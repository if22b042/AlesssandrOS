import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import type { ChatSession } from '../chats/types'
import {
  appendTodo,
  lastTouched,
  nodeExecFile,
  nodeSpawn,
  openEditor,
  openFolder,
  parseStatus,
  ProjectRegistry,
  ProjectRunner,
  REGISTRY_FILE,
  startClaude,
  updateStatus,
  type ExecFileLike,
  type FetchLike,
  type Project,
  type SpawnFn,
  type StatusIo,
  type TouchFs,
} from '../projects'
import type { ProjectView } from './types'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from './util'

const idSchema = z.strictObject({ id: z.string().min(1).max(100) })
const fields = {
  name: z.string().trim().min(1).max(200),
  folder: z.string().min(1).max(1000),
  url: z.string().max(2000).optional(),
  startCommand: z.string().max(2000).optional(),
  editor: z.string().max(200).optional(),
}
const addSchema = z.strictObject(fields)
const updateSchema = z.strictObject({ id: z.string().min(1).max(100), ...fields })
const todoSchema = z.strictObject({ id: z.string().min(1).max(100), text: z.string().trim().min(1).max(500) })

export function nodeTouchFs(): TouchFs {
  return {
    readdir: async (dir) => (await readdir(dir, { withFileTypes: true })).map((e) => ({ name: e.name, isDirectory: e.isDirectory() })),
    mtimeMs: async (p) => (await stat(p)).mtimeMs,
  }
}

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

export interface ProjectsDeps {
  handle: Handle
  dataRoot: string
  userDataDir: string
  /** The chats scan (shared cache). */
  sessions: (refresh?: boolean) => Promise<{ sessions: ChatSession[] }>
  fetch?: FetchLike
  execFile?: ExecFileLike
  spawn?: SpawnFn
  touchFs?: TouchFs
  folderExists?: (folder: string) => Promise<boolean>
  io?: StatusIo
}

export function registerProjects(deps: ProjectsDeps): { runner: ProjectRunner } {
  const { handle } = deps
  const execFile = deps.execFile ?? nodeExecFile
  const registryPath = join(deps.dataRoot, REGISTRY_FILE)
  const folderExists = deps.folderExists ?? ((f: string): Promise<boolean> => stat(f).then((s) => s.isDirectory(), () => false))
  const registry = new ProjectRegistry({
    read: () => readFileOrNull(registryPath),
    write: (text) => writeFileAtomic(registryPath, text),
    folderExists,
  })
  const runner = new ProjectRunner({
    fetch: deps.fetch ?? ((url, init) => fetch(url, init as RequestInit)),
    execFile,
    spawn: deps.spawn ?? nodeSpawn,
    userDataDir: deps.userDataDir,
  })
  const statusIo: StatusIo = deps.io ?? { read: readFileOrNull, writeAtomic: writeFileAtomic }
  const statusPath = (p: Project): string => join(p.folder, 'STATUS.md')

  async function find(id: string): Promise<Project> {
    const p = (await registry.list()).find((x) => x.id === id)
    if (!p) throw new Error('projects: unknown project')
    return p
  }
  const sessionsOf = async (p: Project): Promise<ChatSession[]> => (await deps.sessions()).sessions.filter((s) => norm(s.project) === norm(p.folder))

  handle(CHANNELS.projects.list, async (): Promise<ProjectView[]> =>
    Promise.all(
      (await registry.list()).map(async (project) => {
        const [status, touched, text] = await Promise.all([
          runner.status(project),
          lastTouched(project.folder, deps.touchFs ?? nodeTouchFs()).catch(() => null),
          statusIo.read(statusPath(project)).catch(() => null),
        ])
        return { project, status, lastTouched: touched, statusFile: text === null ? null : parseStatus(text) }
      }),
    ),
  )
  handle(CHANNELS.projects.add, (payload) => registry.upsert(parsePayload(CHANNELS.projects.add, addSchema, payload)))
  handle(CHANNELS.projects.update, async (payload) => {
    const input = parsePayload(CHANNELS.projects.update, updateSchema, payload)
    await find(input.id)
    return registry.upsert(input)
  })
  handle(CHANNELS.projects.remove, (payload) => registry.remove(parsePayload(CHANNELS.projects.remove, idSchema, payload).id))
  handle(CHANNELS.projects.start, async (p) => runner.startProject(await find(parsePayload(CHANNELS.projects.start, idSchema, p).id)))
  handle(CHANNELS.projects.stop, async (p) => runner.stopProject(await find(parsePayload(CHANNELS.projects.stop, idSchema, p).id)))
  handle(CHANNELS.projects.updateStatus, async (payload) => {
    const project = await find(parsePayload(CHANNELS.projects.updateStatus, idSchema, payload).id)
    return updateStatus(project, { run: execFile, sessions: (await deps.sessions()).sessions })
  })
  handle(CHANNELS.projects.addTodo, async (payload) => {
    const { id, text } = parsePayload(CHANNELS.projects.addTodo, todoSchema, payload)
    await appendTodo(statusPath(await find(id)), text, statusIo)
  })
  handle(CHANNELS.projects.openFolder, async (p) => openFolder(await find(parsePayload(CHANNELS.projects.openFolder, idSchema, p).id), execFile))
  handle(CHANNELS.projects.openEditor, async (p) => openEditor(await find(parsePayload(CHANNELS.projects.openEditor, idSchema, p).id), execFile))
  handle(CHANNELS.projects.startClaude, async (p) => startClaude(await find(parsePayload(CHANNELS.projects.startClaude, idSchema, p).id), execFile))
  handle(CHANNELS.projects.chats, async (p) => sessionsOf(await find(parsePayload(CHANNELS.projects.chats, idSchema, p).id)))

  return { runner }
}
