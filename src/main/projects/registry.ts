import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Project, ProjectInput } from './types'

export interface RegistryIo {
  /** Returns the file text, or null when it does not exist. */
  read(): Promise<string | null>
  /** Must write atomically. */
  write(text: string): Promise<void>
  folderExists(folder: string): Promise<boolean>
}

/** Data-folder path of the registry file. */
export const REGISTRY_FILE = 'projects/registry.json'

export function isAbsoluteFolder(folder: string): boolean {
  return path.win32.isAbsolute(folder) || path.posix.isAbsolute(folder)
}

export function isHttpUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

export async function validateProject(input: ProjectInput, io: Pick<RegistryIo, 'folderExists'>): Promise<string | null> {
  if (!input.name || !input.name.trim()) return 'Name is required'
  if (!input.folder || !isAbsoluteFolder(input.folder)) return 'Folder must be an absolute path'
  if (!(await io.folderExists(input.folder))) return 'Folder does not exist'
  if (input.url && !isHttpUrl(input.url)) return 'URL must start with http:// or https://'
  return null
}

function clean(input: ProjectInput, id: string): Project {
  const p: Project = { id, name: input.name.trim(), folder: input.folder }
  if (input.url?.trim()) p.url = input.url.trim()
  if (input.startCommand?.trim()) p.startCommand = input.startCommand.trim()
  if (input.editor?.trim()) p.editor = input.editor.trim()
  return p
}

function isProject(x: unknown): x is Project {
  if (!x || typeof x !== 'object') return false
  const p = x as Record<string, unknown>
  return typeof p.id === 'string' && typeof p.folder === 'string' && typeof p.name === 'string'
}

export class ProjectRegistry {
  constructor(private readonly io: RegistryIo) {}

  async list(): Promise<Project[]> {
    const text = await this.io.read()
    if (!text) return []
    try {
      const data: unknown = JSON.parse(text)
      return Array.isArray(data) ? data.filter(isProject) : []
    } catch {
      return []
    }
  }

  private save(projects: Project[]): Promise<void> {
    return this.io.write(JSON.stringify(projects, null, 2) + '\n')
  }

  /** Adds (no id) or updates (known id). Throws Error with a calm message when invalid. */
  async upsert(input: ProjectInput): Promise<Project> {
    const err = await validateProject(input, this.io)
    if (err) throw new Error(err)
    const all = await this.list()
    const idx = input.id ? all.findIndex((p) => p.id === input.id) : -1
    const project = clean(input, input.id ?? randomUUID())
    if (idx >= 0) all[idx] = project
    else all.push(project)
    await this.save(all)
    return project
  }

  async remove(id: string): Promise<boolean> {
    const all = await this.list()
    const next = all.filter((p) => p.id !== id)
    if (next.length === all.length) return false
    await this.save(next)
    return true
  }
}
