import type { ChatSession, ResumeCommand } from './types'

/** Command to resume a chat: arguments as an array, never a shell string. */
export function resumeCommand(session: Pick<ChatSession, 'cwd' | 'id'>): ResumeCommand {
  return { cwd: session.cwd, file: 'claude', args: ['--resume', session.id] }
}
