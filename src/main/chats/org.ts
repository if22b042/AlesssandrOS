import { ulid } from 'ulid'
import type { ChatFolder, ChatOrgData, ChatSession, GeneratedCache } from './types'

export interface ChatOrgStorage {
  read(): Promise<string | null>
  write(data: string): Promise<void>
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function stringMap(v: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (isRecord(v)) for (const [k, val] of Object.entries(v)) if (typeof val === 'string') out[k] = val
  return out
}

export function emptyChatOrgData(): ChatOrgData {
  return { folders: [], chatFolder: {}, customTitles: {}, generated: {} }
}

/** Tolerant parse of the persisted JSON; drops anything malformed and chats pointing to missing folders. */
export function parseChatOrgData(raw: string | null): ChatOrgData {
  const data = emptyChatOrgData()
  if (!raw) return data
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return data
  }
  if (!isRecord(v)) return data
  if (Array.isArray(v.folders)) {
    for (const f of v.folders) {
      if (isRecord(f) && typeof f.id === 'string' && typeof f.name === 'string') data.folders.push({ id: f.id, name: f.name })
    }
  }
  const ids = new Set(data.folders.map((f) => f.id))
  for (const [chat, folder] of Object.entries(stringMap(v.chatFolder))) if (ids.has(folder)) data.chatFolder[chat] = folder
  data.customTitles = stringMap(v.customTitles)
  if (isRecord(v.generated)) {
    for (const [id, g] of Object.entries(v.generated)) {
      if (isRecord(g) && typeof g.lastAt === 'string' && typeof g.title === 'string') {
        data.generated[id] = {
          lastAt: g.lastAt,
          title: g.title,
          ...(typeof g.summary === 'string' ? { summary: g.summary } : {}),
        }
      }
    }
  }
  return data
}

/**
 * Organisation of chats: user folders (one folder per chat), custom titles, cached generated titles.
 * Mutators are plain synchronous functions; persistence is an explicit `await org.save()`.
 * Saves are serialised: they run strictly in call order, each writing the state as it was when save() was called.
 */
export class ChatOrg {
  private data: ChatOrgData = emptyChatOrgData()
  private queue: Promise<void> = Promise.resolve()

  constructor(
    private readonly storage?: ChatOrgStorage,
    private readonly newId: () => string = ulid,
  ) {}

  static async open(storage?: ChatOrgStorage, newId?: () => string): Promise<ChatOrg> {
    const org = new ChatOrg(storage, newId)
    await org.load()
    return org
  }

  async load(): Promise<void> {
    if (!this.storage) return
    const raw = await this.storage.read().catch(() => null)
    this.data = parseChatOrgData(raw)
  }

  /** Resolves when this save (and every earlier one) finished; rejects if this write failed. */
  save(): Promise<void> {
    const storage = this.storage
    if (!storage) return Promise.resolve()
    const json = JSON.stringify(this.data)
    const run = this.queue.then(() => storage.write(json))
    this.queue = run.catch(() => undefined)
    return run
  }

  snapshot(): ChatOrgData {
    return structuredClone(this.data)
  }

  folders(): ChatFolder[] {
    return this.data.folders.map((f) => ({ ...f }))
  }

  createFolder(name: string): ChatFolder {
    const clean = name.trim()
    if (!clean) throw new Error('Folder name is empty')
    const folder = { id: this.newId(), name: clean }
    this.data.folders.push(folder)
    return { ...folder }
  }

  renameFolder(id: string, name: string): boolean {
    const clean = name.trim()
    const f = this.data.folders.find((x) => x.id === id)
    if (!f || !clean) return false
    f.name = clean
    return true
  }

  /** Removes the folder; its chats become unfiled. */
  deleteFolder(id: string): boolean {
    const before = this.data.folders.length
    this.data.folders = this.data.folders.filter((x) => x.id !== id)
    for (const [chat, folder] of Object.entries(this.data.chatFolder)) if (folder === id) delete this.data.chatFolder[chat]
    return this.data.folders.length < before
  }

  /** Puts the chat into exactly one folder (replacing any previous); `null` unfiles it. */
  moveChat(chatId: string, folderId: string | null): boolean {
    if (folderId === null) {
      delete this.data.chatFolder[chatId]
      return true
    }
    if (!this.data.folders.some((f) => f.id === folderId)) return false
    this.data.chatFolder[chatId] = folderId
    return true
  }

  folderOf(chatId: string): string | null {
    return this.data.chatFolder[chatId] ?? null
  }

  setCustomTitle(chatId: string, title: string | null): void {
    const clean = title?.trim()
    if (clean) this.data.customTitles[chatId] = clean
    else delete this.data.customTitles[chatId]
  }

  customTitle(chatId: string): string | null {
    return this.data.customTitles[chatId] ?? null
  }

  setGenerated(chatId: string, lastAt: string, title: string, summary?: string): void {
    this.data.generated[chatId] = { lastAt, title, ...(summary !== undefined ? { summary } : {}) }
  }

  /** Cached generated title/summary, only while the chat is unchanged (`lastAt` equal). */
  getGenerated(chatId: string, lastAt: string): GeneratedCache | null {
    const g = this.data.generated[chatId]
    return g && g.lastAt === lastAt ? { ...g } : null
  }

  /** True when the generated title must be (re)created: none cached, or the chat changed since. */
  needsGeneration(session: Pick<ChatSession, 'id' | 'lastAt'>): boolean {
    return this.getGenerated(session.id, session.lastAt) === null
  }

  /** Display title: custom, else valid generated, else null. */
  titleOf(session: Pick<ChatSession, 'id' | 'lastAt'>): string | null {
    return this.customTitle(session.id) ?? this.getGenerated(session.id, session.lastAt)?.title ?? null
  }
}
