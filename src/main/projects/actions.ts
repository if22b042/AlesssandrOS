import { execFile } from 'node:child_process'
import type { ActionResult, ExecFileLike, Project } from './types'

/** Real execFile with optional stdin input; argument arrays only, never a shell string. */
export const nodeExecFile: ExecFileLike = (file, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      { cwd: options.cwd, timeout: options.timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => (err ? reject(err) : resolve({ stdout: String(stdout), stderr: String(stderr) })),
    )
    if (options.input !== undefined) child.stdin?.end(options.input)
  })

async function launch(run: ExecFileLike, file: string, args: string[], cwd?: string): Promise<ActionResult> {
  try {
    await run(file, args, cwd ? { cwd } : undefined)
    return { ok: true, message: 'Opened' }
  } catch (e) {
    const err = e as NodeJS.ErrnoException
    // explorer.exe returns exit code 1 even on success.
    if (file === 'explorer.exe' && typeof err.code === 'number') return { ok: true, message: 'Opened' }
    return { ok: false, message: err.code === 'ENOENT' ? `${file} not found` : err.message }
  }
}

export function openFolder(p: Project, run: ExecFileLike = nodeExecFile): Promise<ActionResult> {
  return launch(run, 'explorer.exe', [p.folder])
}

export function openEditor(p: Project, run: ExecFileLike = nodeExecFile): Promise<ActionResult> {
  const editor = p.editor && p.editor !== 'code' ? p.editor : 'code'
  // `code` is a .cmd shim on Windows; run it via cmd.exe with separate arguments.
  if (editor === 'code' && process.platform === 'win32') return launch(run, 'cmd.exe', ['/d', '/c', 'code', p.folder])
  return launch(run, editor, [p.folder])
}

async function hasWindowsTerminal(run: ExecFileLike): Promise<boolean> {
  try {
    await run('where', ['wt.exe'])
    return true
  } catch {
    return false
  }
}

export async function startClaude(
  p: Project,
  run: ExecFileLike = nodeExecFile,
  hasWt: () => Promise<boolean> = () => hasWindowsTerminal(run),
): Promise<ActionResult> {
  if (await hasWt()) return launch(run, 'wt.exe', ['-d', p.folder, 'claude'])
  return launch(run, 'cmd.exe', ['/c', 'start', '', '/d', p.folder, 'claude'])
}
