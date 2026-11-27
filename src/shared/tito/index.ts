/** Owner: P5-Tito. Pure shapes and defaults shared by main (insights, nudges) and the renderer. No I/O. */

export const TITO_CATEGORIES = ['Study', 'Development', 'Games', 'Video', 'Social', 'Communication', 'Browsing', 'Other'] as const
export type TitoCategory = (typeof TITO_CATEGORIES)[number]

/** User recategorisation (FR-TIT-04), stored in `<data>/tito/categories.json`. Keys are normalised (lowercase, no `.exe`). */
export interface CategoryMappings {
  processes: Record<string, string>
  sites: Record<string, string>
}

export interface CategoriesResponse {
  categories: readonly string[]
  mappings: CategoryMappings
}

export interface RecategoriseRequest {
  kind: 'process' | 'site'
  name: string
  /** null removes the user mapping. */
  category: string | null
}

/** A labelled amount of active time. Labels are apps, sites, projects or devices: never window titles. */
export interface TitoRow {
  label: string
  minutes: number
  category?: string
  /** Browser rows: the site, when it was recognised. */
  site?: string
}

export interface TitoDeviceRow {
  device: string
  minutes: number
}

export interface TitoDayRow {
  date: string
  minutes: number
}

export interface TitoSummary {
  from: string
  to: string
  activeMinutes: number
  idleMinutes: number
  apps: TitoRow[]
  sites: TitoRow[]
  categories: TitoRow[]
  projects: TitoRow[]
  devices: TitoDeviceRow[]
  days: TitoDayRow[]
}

/** What the person is doing right now, for the screen header and the nudge. No title. */
export interface TitoCurrent {
  device: string
  app: string
  site?: string
  category: string
  idle: boolean
  start: string
  end: string
}

/** The block the nudge is about, for the full-screen reminder. */
export interface NudgeView {
  blockId: string
  blockTitle: string
  blockKind: string
  /** "YouTube" or the app name. */
  activity: string
  offPlanMinutes: number
}

export type NudgeAction = 'back' | 'snooze'

export const NUDGE_KINDS = ['lecture', 'study', 'training', 'project', 'game', 'appointment', 'other'] as const

export interface NudgeSettings {
  enabled: boolean
  /** Off-plan minutes before the notification. */
  notifyAfterMin: number
  /** Minutes after the notification before the full-screen reminder. */
  fullscreenAfterMin: number
  /** Per block kind: extra process names, sites or title fragments that count as on-plan. */
  allowed: Record<string, string[]>
}

export const NUDGE_DEFAULTS: NudgeSettings = { enabled: true, notifyAfterMin: 5, fullscreenAfterMin: 10, allowed: {} }

/** Settings entity field (optional) merged with the defaults. */
export function resolveNudges(stored: Partial<NudgeSettings> | undefined): NudgeSettings {
  return {
    enabled: stored?.enabled ?? NUDGE_DEFAULTS.enabled,
    notifyAfterMin: stored?.notifyAfterMin ?? NUDGE_DEFAULTS.notifyAfterMin,
    fullscreenAfterMin: stored?.fullscreenAfterMin ?? NUDGE_DEFAULTS.fullscreenAfterMin,
    allowed: stored?.allowed ?? {},
  }
}
