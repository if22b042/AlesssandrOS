/**
 * Pure types for the wiring layer's IPC contract (no runtime imports, so the renderer can import them type-only).
 */
import type { ChatOrgData, ProjectGroup } from '../chats/types'
import type { GameEntry } from '../games/types'
// Structural copies of src/main/projects/types.ts (that file needs DOM/Node globals; this one must stay pure).

export type SecretName = 'moodle.password' | 'mail.gmail.password' | 'mail.sogo.password' | 'sogo.password'
export type HasSecretName = SecretName | 'moodle.token'

export interface SyncStatus<R> {
  configured: boolean
  syncing: boolean
  /** ISO time of the last completed run. */
  lastRun: string | null
  lastError: string | null
  last: R | null
}

export interface CisCounts {
  created: number
  updated: number
  cancelled: number
  conflicts: number
  skipped: number
}

export interface MoodleSyncSummary {
  newFiles: number
  updatedFiles: number
  milestonesCreated: number
  milestonesUpdated: number
  errors: string[]
}
export type MoodleStatus = SyncStatus<MoodleSyncSummary> & { signedIn: boolean }

export interface SogoSyncSummary {
  counts: CisCounts | null
  calendars: number
}
export type SogoStatus = SyncStatus<SogoSyncSummary>

export interface MailSyncSummary {
  fetched: number
  stored: number
  suggestions: number
  /** Mail-to-self commands queued as pending `command` entities. */
  commands: number
  errors: string[]
}
export type MailStatus = SyncStatus<MailSyncSummary>

export interface GamesListResponse {
  games: GameEntry[]
  problems: string[]
}
export type GamesLaunchRequest = { appId: string } | { manualId: string }

export interface ChatsListResponse {
  groups: ProjectGroup[]
  org: ChatOrgData
  scannedAt: string
  total: number
}
export type ChatsOrgRequest =
  | { op: 'get' }
  | { op: 'create-folder'; name: string }
  | { op: 'rename-folder'; id: string; name: string }
  | { op: 'delete-folder'; id: string }
  | { op: 'move-chat'; chatId: string; folderId: string | null }
  | { op: 'set-title'; chatId: string; title: string | null }

export interface HistoryStatus {
  available: boolean
  lastCommit: { commit: string; time: string; reason: string } | null
  lastBackup: { id: string; time: string; sizeBytes: number } | null
  integrity: { ok: boolean; problems: string[]; checkedAt: string } | null
}

export interface WeatherHour {
  /** ISO instant (UTC). */
  time: string
  temperature: number
  precipitationProbability: number
  weatherCode: number
}
export interface WeatherDay {
  /** Vienna date YYYY-MM-DD. */
  date: string
  tMax: number
  tMin: number
  precipitationProbabilityMax: number
  weatherCode: number
}
export interface WeatherData {
  fetchedAt: string
  place: string
  lat: number
  lon: number
  current: { time: string; temperature: number; weatherCode: number } | null
  hourly: WeatherHour[]
  daily: WeatherDay[]
}

export interface ProjectView {
  project: Project
  /** 'up' when the project's URL answers (FR-FAB-04), else 'down'. */
  status: 'up' | 'down'
  /** Newest file mtime in ms since epoch, or null. */
  lastTouched: number | null
  /** Parsed STATUS.md, or null when the file does not exist. */
  statusFile: ParsedStatus | null
}

export type ProjectsAddRequest = Omit<ProjectInput, 'id'>
export type ProjectsUpdateRequest = ProjectInput & { id: string }
export interface Project {
  id: string
  name: string
  folder: string
  url?: string
  startCommand?: string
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

export type Importance = 'important' | 'normal' | 'low'
