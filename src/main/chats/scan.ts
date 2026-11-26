import { basename, extname, join } from 'node:path'
import type { ChatFs, ChatSession } from './types'
import { decodeFolderName, isWorktreePath, makeKnown, nodeChatFs, normalizePath, projectOf } from './util'

/** Synthetic user lines produced by Claude Code itself, not typed by the user. */
const NOISE_PREFIXES = [
  '<system-reminder',
  '<task-notification',
  '<local-command-caveat',
  '<command-name',
  '<command-message',
  '<local-command-stdout',
]
const FIRST_TEXT_MAX = 200
const CONCURRENCY = 8

function isNoise(text: string): boolean {
  const t = text.trimStart()
  return NOISE_PREFIXES.some((p) => t.startsWith(p))
}

/** Real text blocks of a message: only `type === 'text'` blocks (or a plain string), noise dropped. */
function realTexts(content: unknown): string[] {
  const raw: string[] = []
  if (typeof content === 'string') raw.push(content)
  else if (Array.isArray(content)) {
    for (const b of content) {
      if (b && typeof b === 'object') {
        const o = b as Record<string, unknown>
        if (o.type === 'text' && typeof o.text === 'string') raw.push(o.text)
      }
    }
  }
  return raw.filter((t) => t.trim() !== '' && !isNoise(t))
}

function clip(text: string): string {
  let out = text.trim().slice(0, FIRST_TEXT_MAX)
  const last = out.charCodeAt(out.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1)
  return out
}

function stampMs(ts: string): number {
  return Date.parse(ts) || 0
}

interface Parsed {
  session: ChatSession
  hasCwd: boolean
}

async function parseOne(fs: ChatFs, file: string, folderName: string): Promise<Parsed> {
  let cwd = ''
  let startedAt = ''
  let lastAt = ''
  let messageCount = 0
  let firstUserText = ''
  let summaryLine: string | undefined
  let gitBranch: string | undefined

  try {
    for await (let line of fs.lines(file)) {
      if (line.charCodeAt(0) === 0xfeff) line = line.slice(1)
      if (line.trim() === '') continue
      let o: Record<string, unknown>
      try {
        const v: unknown = JSON.parse(line)
        if (!v || typeof v !== 'object' || Array.isArray(v)) continue
        o = v as Record<string, unknown>
      } catch {
        continue
      }
      if (!cwd && typeof o.cwd === 'string' && o.cwd) cwd = o.cwd
      if (!gitBranch && typeof o.gitBranch === 'string' && o.gitBranch) gitBranch = o.gitBranch
      if (typeof o.timestamp === 'string' && o.timestamp) {
        if (!startedAt || stampMs(o.timestamp) < stampMs(startedAt)) startedAt = o.timestamp
        if (!lastAt || stampMs(o.timestamp) > stampMs(lastAt)) lastAt = o.timestamp
      }
      const type = o.type
      if (type === 'summary') {
        if (summaryLine === undefined && typeof o.summary === 'string') summaryLine = o.summary
        continue
      }
      if (o.isMeta === true || o.isSidechain === true) continue
      const content =
        o.message && typeof o.message === 'object' ? (o.message as Record<string, unknown>).content : undefined
      if (type === 'user') {
        const texts = realTexts(content)
        if (texts.length > 0) {
          messageCount += 1
          if (!firstUserText) firstUserText = clip(texts[0] as string)
        }
      } else if (type === 'assistant') {
        messageCount += 1
      }
    }
  } catch {
    // unreadable file: keep what was read so far
  }

  const hasCwd = cwd !== ''
  if (!hasCwd) cwd = decodeFolderName(folderName)
  cwd = normalizePath(cwd)
  return {
    hasCwd,
    session: {
      id: basename(file, extname(file)),
      file,
      cwd,
      project: cwd,
      isWorktree: isWorktreePath(cwd),
      startedAt,
      lastAt,
      messageCount,
      firstUserText,
      ...(summaryLine !== undefined ? { summaryLine } : {}),
      ...(gitBranch !== undefined ? { gitBranch } : {}),
    },
  }
}

async function sessionFiles(fs: ChatFs, root: string): Promise<{ file: string; folder: string }[]> {
  const out: { file: string; folder: string }[] = []
  let top: Awaited<ReturnType<ChatFs['readdir']>>
  try {
    top = await fs.readdir(root)
  } catch {
    return out
  }
  for (const dir of top) {
    if (!dir.isDirectory()) continue
    let children: Awaited<ReturnType<ChatFs['readdir']>>
    try {
      children = await fs.readdir(join(root, dir.name))
    } catch {
      continue
    }
    for (const c of children) {
      if (c.isFile() && c.name.endsWith('.jsonl')) out.push({ file: join(root, dir.name, c.name), folder: dir.name })
    }
  }
  return out
}

/**
 * Lists every session under `root` (`<root>/<encoded-folder>/<id>.jsonl`). Strictly read-only; each file is
 * streamed line by line. `fs` defaults to the real filesystem.
 */
export async function scanSessions(root: string, fs: ChatFs = nodeChatFs()): Promise<ChatSession[]> {
  const files = await sessionFiles(fs, root)
  files.sort((a, b) => a.file.localeCompare(b.file))
  const parsed: Parsed[] = new Array<Parsed>(files.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = next++
      if (i >= files.length) return
      const f = files[i] as { file: string; folder: string }
      parsed[i] = await parseOne(fs, f.file, f.folder)
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker))

  // Known projects: only non-worktree cwds (BR: a worktree path is never a project of its own).
  const known = makeKnown(parsed.filter((p) => !p.session.isWorktree).map((p) => p.session.cwd))
  return parsed.map((p) => ({ ...p.session, project: projectOf(p.session.cwd, known) }))
}
