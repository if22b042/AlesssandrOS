import { normaliseProcess } from '../../shared/rituals'
import type { CategoryMappings, TitoCategory } from '../../shared/tito'

export interface ProjectRef {
  name: string
  folder: string
  url?: string
}

export interface CategoryContext {
  mappings: CategoryMappings
  /** Normalised exe names of Giacomo's manual games (BR-08, FR-TIT-04 "per game"). */
  gameProcesses?: ReadonlySet<string>
}

export interface Classified {
  /** Display name of the app (normalised process name; "Hidden" for excluded samples). */
  app: string
  site?: string
  category: string
}

const BROWSERS = ['chrome', 'msedge', 'edge', 'firefox', 'opera', 'brave', 'vivaldi', 'safari', 'chromium', 'iexplore', 'arc']

const PROCESS_CATEGORY: Record<string, TitoCategory> = {
  code: 'Development',
  idea64: 'Development',
  devenv: 'Development',
  windowsterminal: 'Development',
  pwsh: 'Development',
  powershell: 'Development',
  cmd: 'Development',
  git: 'Development',
  acrord32: 'Study',
  acrobat: 'Study',
  sumatrapdf: 'Study',
  winword: 'Study',
  powerpnt: 'Study',
  excel: 'Study',
  onenote: 'Study',
  obsidian: 'Study',
  alessandros: 'Study',
  electron: 'Study',
  steam: 'Games',
  steamwebhelper: 'Games',
  epicgameslauncher: 'Games',
  discord: 'Communication',
  teams: 'Communication',
  slack: 'Communication',
  whatsapp: 'Communication',
  telegram: 'Communication',
  outlook: 'Communication',
  thunderbird: 'Communication',
  spotify: 'Video',
  vlc: 'Video',
}

/** Sites recognised in a browser title: token match, then category. */
const SITES: readonly { site: string; pattern: RegExp; category: TitoCategory }[] = [
  { site: 'youtube', pattern: /(^|[^a-z0-9-])youtube($|[^a-z0-9-])/i, category: 'Video' },
  { site: 'netflix', pattern: /(^|[^a-z0-9-])netflix($|[^a-z0-9-])/i, category: 'Video' },
  { site: 'twitch', pattern: /(^|[^a-z0-9-])twitch($|[^a-z0-9-])/i, category: 'Video' },
  { site: 'instagram', pattern: /(^|[^a-z0-9-])instagram($|[^a-z0-9-])/i, category: 'Social' },
  { site: 'reddit', pattern: /(^|[^a-z0-9-])reddit($|[^a-z0-9-])/i, category: 'Social' },
  { site: 'x.com', pattern: /(^|[^a-z0-9-])x\.com($|[^a-z0-9-])/i, category: 'Social' },
  { site: 'facebook', pattern: /(^|[^a-z0-9-])facebook($|[^a-z0-9-])/i, category: 'Social' },
  { site: 'tiktok', pattern: /(^|[^a-z0-9-])tiktok($|[^a-z0-9-])/i, category: 'Social' },
  { site: 'moodle', pattern: /(^|[^a-z0-9-])moodle($|[^a-z0-9-])/i, category: 'Study' },
  { site: 'wikipedia', pattern: /(^|[^a-z0-9-])wikipedia($|[^a-z0-9-])/i, category: 'Study' },
  { site: 'github', pattern: /(^|[^a-z0-9-])github($|[^a-z0-9-])/i, category: 'Development' },
  { site: 'stackoverflow', pattern: /(^|[^a-z0-9-])stack ?overflow($|[^a-z0-9-])/i, category: 'Development' },
  { site: 'localhost', pattern: /(^|[^a-z0-9-])localhost(:\d+)?($|[^a-z0-9-])/i, category: 'Development' },
  { site: 'gmail', pattern: /(^|[^a-z0-9-])(gmail|sogo)($|[^a-z0-9-])/i, category: 'Communication' },
]

const DOMAIN = /(?:^|[\s(/])((?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|at|it|edu|ac\.at|ai|co|app))(?=$|[\s):/])/i

export function isBrowser(process: string): boolean {
  const name = normaliseProcess(process)
  return BROWSERS.some((b) => name === b || name.includes(b))
}

/** Site of a browser title: a known site by pattern, else the first domain written in the title. */
export function siteOf(title: string): { site: string; category?: TitoCategory } | undefined {
  const known = SITES.find((s) => s.pattern.test(title))
  if (known) return { site: known.site, category: known.category }
  const domain = DOMAIN.exec(title)?.[1]?.toLowerCase()
  return domain ? { site: domain } : undefined
}

/** FR-TIT-04: user mapping wins (site, then app), then game exes, then built-in rules. `title` may be 'excluded'. */
export function classify(process: string, title: string, ctx: CategoryContext): Classified {
  const key = normaliseProcess(process)
  if (title === 'excluded') return { app: 'Hidden', category: ctx.mappings.processes[key] ?? 'Other' }
  const app = key === '' ? 'Unknown' : key
  const site = isBrowser(key) ? siteOf(title) : undefined
  if (site) {
    const mapped = ctx.mappings.sites[site.site]
    if (mapped) return { app, site: site.site, category: mapped }
  }
  const mappedApp = ctx.mappings.processes[key]
  if (mappedApp) return { app, ...(site ? { site: site.site } : {}), category: mappedApp }
  if (ctx.gameProcesses?.has(key)) return { app, category: 'Games' }
  const builtIn = PROCESS_CATEGORY[key]
  if (builtIn) return { app, category: builtIn }
  if (isBrowser(key)) return { app, ...(site ? { site: site.site } : {}), category: site?.category ?? 'Browsing' }
  return { app, category: 'Other' }
}

/** Last path segment of a folder, either slash style. */
function baseName(folder: string): string {
  return folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
}

function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return undefined
  }
}

function includesToken(title: string, needle: string): boolean {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i').test(title)
}

/** FR-TIT-04 / FR-FAB-09: the project whose folder name, name or URL host appears in the title (longest match wins). */
export function projectOf(title: string, projects: readonly ProjectRef[]): string | undefined {
  if (title === '' || title === 'excluded') return undefined
  let best: { name: string; length: number } | undefined
  for (const project of projects) {
    const needles = [baseName(project.folder), project.name, hostOf(project.url)].filter((n): n is string => !!n && n.trim().length >= 3)
    for (const needle of needles) {
      if (includesToken(title, needle.trim()) && (!best || needle.length > best.length)) best = { name: project.name, length: needle.length }
    }
  }
  return best?.name
}
