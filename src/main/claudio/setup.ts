import { readFile, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { parse } from 'yaml'
import { parseDecisions } from './decisions'
import type { AgentInfo, ClaudeMdInfo, HookInfo, RuleInfo, Scope, SetupScan, SkillInfo } from './types'
import { DECISIONS_END, DECISIONS_START } from './types'

export function defaultClaudeHome(): string {
  return join(homedir(), '.claude')
}

export async function readText(path: string): Promise<string | undefined> {
  try {
    const t = await readFile(path, 'utf8')
    return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t
  } catch {
    return undefined
  }
}

async function listDir(path: string): Promise<string[]> {
  try {
    return (await readdir(path)).sort()
  } catch {
    return []
  }
}

export interface Frontmatter {
  name?: string
  description?: string
  body: string
}

/** YAML frontmatter (`name`, `description`); missing or broken frontmatter gives empty fields, never throws. */
export function parseFrontmatter(text: string): Frontmatter {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!m) return { body: text }
  const body = text.slice(m[0].length)
  try {
    const v: unknown = parse(m[1] as string)
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { body }
    const o = v as Record<string, unknown>
    const str = (x: unknown): string | undefined =>
      typeof x === 'string' ? x.trim() : typeof x === 'number' ? String(x) : undefined
    const name = str(o.name)
    const description = str(o.description)
    return { body, ...(name ? { name } : {}), ...(description !== undefined ? { description } : {}) }
  } catch {
    return { body }
  }
}

/** Top-level bullets and headings of a CLAUDE.md (code fences and the managed decisions section skipped). */
export function parseRules(text: string): RuleInfo[] {
  const out: RuleInfo[] = []
  const lines = text.split(/\r?\n/)
  let fence = false
  let managed = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string
    if (line.trim() === DECISIONS_START) managed = true
    if (managed) {
      if (line.trim() === DECISIONS_END) managed = false
      continue
    }
    if (/^(```|~~~)/.test(line)) {
      fence = !fence
      continue
    }
    if (fence) continue
    const h = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)
    if (h) {
      out.push({ text: h[1] as string, line: i + 1, kind: 'heading' })
      continue
    }
    const b = /^(?:[-*+]|\d+[.)])\s+(.+?)\s*$/.exec(line)
    if (b) out.push({ text: b[1] as string, line: i + 1, kind: 'bullet' })
  }
  return out
}

async function scanClaudeMd(path: string, scope: Scope, projectDir?: string): Promise<ClaudeMdInfo | undefined> {
  const text = await readText(path)
  if (text === undefined) return undefined
  return {
    scope,
    source: path,
    rules: parseRules(text),
    decisions: parseDecisions(text, scope === 'global' ? 'global' : (projectDir ?? 'project')),
  }
}

async function readSkillDirs(skillsDir: string, scope: Scope, origin: SkillInfo['origin']): Promise<SkillInfo[]> {
  const out: SkillInfo[] = []
  for (const entry of await listDir(skillsDir)) {
    const file = join(skillsDir, entry, 'SKILL.md')
    const text = await readText(file)
    if (text === undefined) continue
    const fm = parseFrontmatter(text)
    out.push({
      name: fm.name ?? entry,
      description: fm.description ?? '',
      scope,
      origin,
      source: file,
      body: fm.body,
    })
  }
  return out
}

const SKIP_DIRS = new Set(['node_modules', '.git'])

/** Folders named `skills` anywhere under `root` (bounded depth). */
async function findSkillsDirs(root: string, depth = 0): Promise<string[]> {
  if (depth > 8) return []
  const out: string[] = []
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return out
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const e of entries) {
    if (!e.isDirectory() || SKIP_DIRS.has(e.name)) continue
    const p = join(root, e.name)
    if (e.name === 'skills') out.push(p)
    else out.push(...(await findSkillsDirs(p, depth + 1)))
  }
  return out
}

async function readAgents(dir: string, scope: Scope): Promise<AgentInfo[]> {
  const out: AgentInfo[] = []
  for (const f of await listDir(dir)) {
    if (!f.toLowerCase().endsWith('.md')) continue
    const file = join(dir, f)
    const text = await readText(file)
    if (text === undefined) continue
    const fm = parseFrontmatter(text)
    out.push({
      name: fm.name ?? basename(f, '.md'),
      description: fm.description ?? '',
      scope,
      source: file,
      body: fm.body,
    })
  }
  return out
}

/** Flattens the `hooks` object of a settings file: one entry per inner hook. */
export function parseHooks(json: unknown, scope: Scope, source: string): HookInfo[] {
  const out: HookInfo[] = []
  if (!json || typeof json !== 'object') return out
  const hooks = (json as Record<string, unknown>).hooks
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return out
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue
    for (const g of groups) {
      if (!g || typeof g !== 'object') continue
      const grp = g as Record<string, unknown>
      const matcher = typeof grp.matcher === 'string' ? grp.matcher : ''
      const inner = Array.isArray(grp.hooks) ? grp.hooks : []
      for (const h of inner) {
        if (!h || typeof h !== 'object') continue
        const ho = h as Record<string, unknown>
        const command = typeof ho.command === 'string' ? ho.command : typeof ho.prompt === 'string' ? ho.prompt : ''
        out.push({ event, matcher, command, scope, source, index: out.length })
      }
    }
  }
  return out
}

async function readHooks(file: string, scope: Scope): Promise<HookInfo[]> {
  const text = await readText(file)
  if (text === undefined) return []
  try {
    return parseHooks(JSON.parse(text), scope, file)
  } catch {
    return []
  }
}

function dedupeBy<T>(items: T[], key: (t: T) => string): T[] {
  const seen = new Set<string>()
  return items.filter((i) => {
    const k = key(i)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** Reads the Claude setup (read-only, BR-06). Same-named skills/agents in one scope keep the first found. */
export async function scanSetup(opts: { claudeHome?: string; projectDir?: string } = {}): Promise<SetupScan> {
  const claudeHome = opts.claudeHome ?? defaultClaudeHome()
  const projectDir = opts.projectDir
  const claudeMds: ClaudeMdInfo[] = []
  const g = await scanClaudeMd(join(claudeHome, 'CLAUDE.md'), 'global')
  if (g) claudeMds.push(g)

  const skills: SkillInfo[] = [...(await readSkillDirs(join(claudeHome, 'skills'), 'global', 'user'))]
  for (const dir of await findSkillsDirs(join(claudeHome, 'plugins'))) {
    skills.push(...(await readSkillDirs(dir, 'global', 'plugin')))
  }
  const agents: AgentInfo[] = [...(await readAgents(join(claudeHome, 'agents'), 'global'))]
  const hooks: HookInfo[] = [
    ...(await readHooks(join(claudeHome, 'settings.json'), 'global')),
    ...(await readHooks(join(claudeHome, 'settings.local.json'), 'global')),
  ]

  if (projectDir) {
    const p = await scanClaudeMd(join(projectDir, 'CLAUDE.md'), 'project', projectDir)
    if (p) claudeMds.push(p)
    const dot = join(projectDir, '.claude')
    skills.push(...(await readSkillDirs(join(dot, 'skills'), 'project', 'project')))
    agents.push(...(await readAgents(join(dot, 'agents'), 'project')))
    hooks.push(...(await readHooks(join(dot, 'settings.json'), 'project')))
    hooks.push(...(await readHooks(join(dot, 'settings.local.json'), 'project')))
  }

  return {
    claudeHome,
    ...(projectDir ? { projectDir } : {}),
    claudeMds,
    skills: dedupeBy(skills, (s) => `${s.scope}:${s.name.toLowerCase()}`),
    agents: dedupeBy(agents, (a) => `${a.scope}:${a.name.toLowerCase()}`),
    hooks,
  }
}
