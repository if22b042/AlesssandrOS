export interface Project {
  id: string
  name: string
  /** Absolute folder path. */
  folder: string
  url?: string
  startCommand?: string
  /** 'code' = VS Code; any other string is a command name. */
  editor?: string
}

export type ProjectInput = Omit<Project, 'id'> & { id?: string }

export interface ParsedStatus {
  goal: string
  todos: { text: string; done: boolean }[]
  open: string[]
  progress: string[]
  lastUpdated?: string
}

export interface ActionResult {
  ok: boolean
  message: string
}

export type FetchLike = (url: string, init?: { signal?: AbortSignal; method?: string }) => Promise<{ status: number }>

export type ExecFileLike = (
  file: string,
  args: string[],
  options?: { cwd?: string; input?: string; timeout?: number },
) => Promise<{ stdout: string; stderr: string }>
