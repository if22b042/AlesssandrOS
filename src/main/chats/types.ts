export interface ChatSession {
  id: string
  file: string
  cwd: string
  /** Parent project path (worktrees folded in), display casing. */
  project: string
  isWorktree: boolean
  startedAt: string
  lastAt: string
  /** Real user + assistant messages (no meta, sidechain or tool results). */
  messageCount: number
  /** First real user text, max 200 chars. */
  firstUserText: string
  summaryLine?: string
  gitBranch?: string
}

export interface ChatFolder {
  id: string
  name: string
}

export interface GeneratedCache {
  lastAt: string
  title: string
  summary?: string
}

export interface ChatOrgData {
  folders: ChatFolder[]
  chatFolder: Record<string, string>
  customTitles: Record<string, string>
  generated: Record<string, GeneratedCache>
}

/** Subset of fs.Dirent; the methods are called, never read as properties. */
export interface ChatDirent {
  name: string
  isDirectory(): boolean
  isFile(): boolean
}

/** Read-only view of the sessions root (BR-06): no write method exists on purpose. */
export interface ChatFs {
  readdir(path: string): Promise<ChatDirent[]>
  /** Streams the file line by line (UTF-8). Never loads the whole file. */
  lines(path: string): AsyncIterable<string>
}

export interface ResumeCommand {
  cwd: string
  file: 'claude'
  args: ['--resume', string]
}

export interface ProjectGroup {
  project: string
  sessions: ChatSession[]
}
