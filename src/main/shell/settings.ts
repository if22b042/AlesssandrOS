import { ulid } from 'ulid'
import { settingsSchema, type Settings } from '../../shared/types'
import type { DataStore } from '../data/DataStore'

/** FR-SYS-08: one `settings` entity in the data folder is the single source of truth. */
const PATCH_KEYS = ['autostart', 'escapeHotkey', 'timeZone', 'localModel', 'titoExclude', 'nudges', 'umbertoFallbackModels'] as const

export type SettingsPatch = Partial<Pick<Settings, (typeof PATCH_KEYS)[number]>>

export function defaultSettings(): Settings {
  const now = new Date().toISOString()
  return settingsSchema.parse({
    id: ulid(),
    type: 'settings',
    created: now,
    updated: now,
    device: 'shell',
    autostart: true,
    escapeHotkey: 'Super+Escape',
    timeZone: 'Europe/Vienna',
    localModel: 'qwen3:8b',
    titoExclude: [],
  })
}

/** Reads the settings entity, creating it with defaults on first start. */
export async function loadSettings(store: DataStore): Promise<Settings> {
  const existing = (await store.list('settings'))[0]
  if (existing) return settingsSchema.parse(existing.frontmatter)
  const written = await store.write({ frontmatter: defaultSettings(), body: '' })
  return settingsSchema.parse(written.frontmatter)
}

/** Validates a partial update against the shared schema before writing it. */
export async function updateSettings(store: DataStore, patch: SettingsPatch): Promise<Settings> {
  const current = await loadSettings(store)
  const candidate: Record<string, unknown> = { ...current }
  const raw = patch as unknown as Record<string, unknown>
  for (const key of PATCH_KEYS) if (key in patch) candidate[key] = raw[key]
  const parsed = settingsSchema.safeParse(candidate)
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
    throw new Error(`Invalid settings: ${detail}`)
  }
  const written = await store.write({ frontmatter: parsed.data, body: '' })
  return settingsSchema.parse(written.frontmatter)
}
