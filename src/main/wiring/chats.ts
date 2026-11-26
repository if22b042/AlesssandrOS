import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '../../shared/ipc/channels'
import { ChatOrg, groupByProject, resumeCommand, scanSessions, searchChats, type ChatFs, type ChatOrgData, type ChatSession } from '../chats'
import type { ChatsListResponse } from './types'
import { parsePayload, readFileOrNull, writeFileAtomic, type Handle } from './util'

export const CHATS_ORG_FILE = 'claudio/chats.json'

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'session id')
const listSchema = z.strictObject({ refresh: z.boolean().optional(), query: z.string().max(500).optional() }).optional()
const resumeSchema = z.strictObject({ id: idSchema })
const orgSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('get') }),
  z.strictObject({ op: z.literal('create-folder'), name: z.string().trim().min(1).max(100) }),
  z.strictObject({ op: z.literal('rename-folder'), id: z.string().min(1).max(100), name: z.string().trim().min(1).max(100) }),
  z.strictObject({ op: z.literal('delete-folder'), id: z.string().min(1).max(100) }),
  z.strictObject({ op: z.literal('move-chat'), chatId: idSchema, folderId: z.string().min(1).max(100).nullable() }),
  z.strictObject({ op: z.literal('set-title'), chatId: idSchema, title: z.string().max(200).nullable() }),
])

/** Spawns a detached process; resolves once it started, rejects if it could not (e.g. ENOENT). */
export function nodeSpawnDetached(file: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, detached: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

export interface ChatsDeps {
  handle: Handle
  dataRoot: string
  /** `~/.claude/projects` (read-only, BR-06). */
  claudeProjectsRoot: string
  now?: () => Date
  chatFs?: ChatFs
  spawnDetached?: (file: string, args: string[], cwd: string) => Promise<void>
  dirExists?: (path: string) => Promise<boolean>
}

export interface ChatsService {
  /** Cached scan; `refresh` rescans. Concurrent calls share one scan. */
  sessions(refresh?: boolean): Promise<{ sessions: ChatSession[]; scannedAt: string }>
  org(): Promise<ChatOrg>
}

const isAbsoluteWindows = (p: string): boolean => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')

export function registerChats(deps: ChatsDeps): ChatsService {
  const { handle, now = () => new Date() } = deps
  const orgPath = join(deps.dataRoot, CHATS_ORG_FILE)
  const spawnDetached = deps.spawnDetached ?? nodeSpawnDetached
  const dirExists = deps.dirExists ?? ((p: string): Promise<boolean> => stat(p).then((s) => s.isDirectory(), () => false))

  let cache: { sessions: ChatSession[]; scannedAt: string } | undefined
  let scanning: Promise<void> | undefined
  let orgPromise: Promise<ChatOrg> | undefined

  async function sessions(refresh = false): Promise<{ sessions: ChatSession[]; scannedAt: string }> {
    if (refresh || !cache) {
      scanning ??= scanSessions(deps.claudeProjectsRoot, deps.chatFs)
        .then((list) => {
          cache = { sessions: list, scannedAt: now().toISOString() }
        })
        .finally(() => {
          scanning = undefined
        })
      await scanning
    }
    return cache as { sessions: ChatSession[]; scannedAt: string }
  }

  const org = (): Promise<ChatOrg> =>
    (orgPromise ??= ChatOrg.open({ read: () => readFileOrNull(orgPath), write: (text) => writeFileAtomic(orgPath, text) }))

  handle(CHANNELS.chats.list, async (payload): Promise<ChatsListResponse> => {
    const req = parsePayload(CHANNELS.chats.list, listSchema, payload) ?? {}
    const [{ sessions: all, scannedAt }, o] = [await sessions(req.refresh === true), await org()]
    const found = req.query ? searchChats(all, o, req.query) : all
    return { groups: groupByProject(found), org: o.snapshot(), scannedAt, total: found.length }
  })

  handle(CHANNELS.chats.org, async (payload): Promise<ChatOrgData> => {
    const req = parsePayload(CHANNELS.chats.org, orgSchema, payload)
    const o = await org()
    switch (req.op) {
      case 'get':
        return o.snapshot()
      case 'create-folder':
        o.createFolder(req.name)
        break
      case 'rename-folder':
        if (!o.renameFolder(req.id, req.name)) throw new Error('chats:org: no such folder')
        break
      case 'delete-folder':
        if (!o.deleteFolder(req.id)) throw new Error('chats:org: no such folder')
        break
      case 'move-chat':
        if (!o.moveChat(req.chatId, req.folderId)) throw new Error('chats:org: no such folder')
        break
      case 'set-title':
        o.setCustomTitle(req.chatId, req.title)
        break
    }
    await o.save()
    return o.snapshot()
  })

  handle(CHANNELS.chats.resume, async (payload) => {
    const { id } = parsePayload(CHANNELS.chats.resume, resumeSchema, payload)
    let session = (await sessions()).sessions.find((s) => s.id === id)
    session ??= (await sessions(true)).sessions.find((s) => s.id === id)
    if (!session) throw new Error('chats:resume: unknown chat')
    const cmd = resumeCommand(session)
    if (!isAbsoluteWindows(cmd.cwd) || !(await dirExists(cmd.cwd))) throw new Error('chats:resume: the project folder no longer exists')
    // Windows Terminal: `;` would split wt's own command line, so such folders use the plain console route.
    const viaCmd = (): Promise<void> => spawnDetached('cmd.exe', ['/d', '/c', 'start', '', cmd.file, ...cmd.args], cmd.cwd)
    if (cmd.cwd.includes(';')) return viaCmd()
    try {
      await spawnDetached('wt.exe', ['-d', cmd.cwd, cmd.file, ...cmd.args], cmd.cwd)
    } catch {
      await viaCmd()
    }
  })

  return { sessions, org }
}
