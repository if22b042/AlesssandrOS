import { execFile } from 'node:child_process'

export interface GitResult {
  code: number
  stdout: string
  stderr: string
}

export interface GitRunner {
  /** Queues `fn`: all git work in one data folder runs one operation at a time. */
  enqueue<T>(fn: () => Promise<T>): Promise<T>
  /** Runs git (never through a shell). Throws unless the exit code is 0 or `allowFail` is set. */
  run(args: string[], opts?: { input?: string; allowFail?: boolean }): Promise<GitResult>
  /** stdout of a successful run. */
  out(args: string[], opts?: { input?: string }): Promise<string>
}

const BASE_ARGS = [
  '-c', 'core.autocrlf=false',
  '-c', 'core.quotepath=off',
  '-c', 'core.longpaths=true',
  '-c', 'user.name=AlessandrOS',
  '-c', 'user.email=aos@localhost',
  '--literal-pathspecs',
]

/** Thin wrapper over the system `git`. Identity is passed per command; nothing is ever written to git config. */
export function createGitRunner(cwd: string, env: () => Record<string, string>): GitRunner {
  let tail: Promise<unknown> = Promise.resolve()

  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const result = tail.then(fn, fn)
    tail = result.catch(() => undefined)
    return result
  }

  const run: GitRunner['run'] = (args, opts = {}) =>
    new Promise<GitResult>((resolve, reject) => {
      const child = execFile(
        'git',
        // A data folder copied from another PC can belong to another Windows user; git refuses it without this.
        ['-c', `safe.directory=${cwd.replaceAll('\\', '/')}`, ...BASE_ARGS, ...args],
        { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env() } },
        (error, stdout, stderr) => {
          if (error) {
            const code: unknown = (error as { code?: unknown }).code
            if (typeof code !== 'number') return reject(new Error(`git could not be started: ${error.message}`))
            if (!opts.allowFail) return reject(new Error(`git ${args[0] ?? ''} failed (${code}): ${(stderr || stdout).trim()}`))
            return resolve({ code, stdout, stderr })
          }
          resolve({ code: 0, stdout, stderr })
        },
      )
      child.stdin?.on('error', () => undefined)
      child.stdin?.end(opts.input ?? '')
    })

  return { enqueue, run, out: async (args, opts) => (await run(args, opts)).stdout }
}
