import { readJson, writeJson, type KeyValue } from './storage'

export type AlarmMode = 'manager' | 'clock-app'

export interface AppSettings {
  /** `http://192.168.1.20:47831` once paired. */
  baseUrl: string | null
  token: string | null
  deviceName: string
  /** FR-AND-01: off until the user switches it on. */
  alarmFromPlan: boolean
  alarmMode: AlarmMode
  usageUpload: boolean
}

export const DEFAULT_SETTINGS: AppSettings = {
  baseUrl: null,
  token: null,
  deviceName: 'My phone',
  alarmFromPlan: false,
  alarmMode: 'manager',
  usageUpload: false,
}

const KEY = 'aos.settings'

export function loadSettings(kv: KeyValue): AppSettings {
  return { ...DEFAULT_SETTINGS, ...readJson<Partial<AppSettings>>(kv, KEY, {}) }
}

export function saveSettings(kv: KeyValue, patch: Partial<AppSettings>): AppSettings {
  const next = { ...loadSettings(kv), ...patch }
  writeJson(kv, KEY, next)
  return next
}

export const isPaired = (s: AppSettings): boolean => s.baseUrl !== null && s.token !== null
