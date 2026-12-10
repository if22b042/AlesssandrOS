import type { GatedRequest } from '../AiLayer'

export interface Completion {
  text: string
  usage?: { inputTokens?: number; outputTokens?: number }
}

export type LocalHealth =
  | { ok: true }
  | { ok: false; reason: 'not-installed' | 'not-running' | 'model-missing'; message: string }

/** Local model. Receives any text: it never leaves the device. */
export interface LocalProvider {
  complete(prompt: string): Promise<Completion>
  health(): Promise<LocalHealth>
}

/** Claude. Only accepts a GatedRequest, i.e. the output of the privacy gate. */
export interface ClaudeProvider {
  send(request: GatedRequest): Promise<Completion>
}

export interface ExecFileOptions {
  cwd?: string
  /** Full child environment (callers merge with process.env). */
  env?: NodeJS.ProcessEnv
  timeout: number
  maxBuffer: number
  windowsHide: boolean
  shell: false
}

export type ExecFileCallback = (
  error: (Error & { code?: string | number; killed?: boolean; signal?: string | null }) | null,
  stdout: string,
  stderr: string,
) => void

export interface ChildStdin {
  write(chunk: string): unknown
  end(): unknown
  on(event: 'error', listener: (err: Error) => void): unknown
}

/** Subset of `child_process.execFile` that the providers use (injectable for tests). */
export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: ExecFileOptions,
  callback: ExecFileCallback,
) => { stdin: ChildStdin | null }
