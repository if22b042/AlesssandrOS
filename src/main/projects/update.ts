import path from 'node:path'
import type { ChatSession } from '../chats/types'
import { buildStatusPrompt } from './statusPrompt'
import type { ActionResult, ExecFileLike, Project } from './types'

export const CLAUDE_ARGS = ['-p', '--output-format', 'json', '--allowedTools', 'Read,Glob,Grep,Write']

function norm(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** Session files whose (worktree-folded) project is this project's folder. */
export function sessionFilesFor(project: Project, sessions: ChatSession[]): string[] {
  const key = norm(project.folder)
  return sessions.filter((s) => norm(s.project) === key).map((s) => s.file)
}

export interface UpdateStatusDeps {
  run: ExecFileLike
  sessions: ChatSession[]
  claudePath?: string
  today?: string
  /** Default 10 minutes. */
  timeoutMs?: number
}

/** FR-FAB-06: runs the Claude CLI headless in the project folder; Claude writes STATUS.md itself. */
export async function updateStatus(project: Project, deps: UpdateStatusDeps): Promise<ActionResult> {
  const today = deps.today ?? new Date().toISOString().slice(0, 10)
  const prompt = buildStatusPrompt(project.name, sessionFilesFor(project, deps.sessions), today)
  try {
    await deps.run(deps.claudePath ?? 'claude', CLAUDE_ARGS, {
      cwd: project.folder,
      input: prompt,
      timeout: deps.timeoutMs ?? 600_000,
    })
    return { ok: true, message: `STATUS.md updated (${path.join(project.folder, 'STATUS.md')})` }
  } catch (e) {
    const err = e as NodeJS.ErrnoException
    if (err.code === 'ENOENT') return { ok: false, message: 'Claude CLI not installed' }
    return { ok: false, message: `Claude could not update the status: ${err.message}` }
  }
}
