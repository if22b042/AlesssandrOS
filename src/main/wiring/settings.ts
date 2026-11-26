import { settingsSchema, type Settings } from '../../shared/types'
import type { DataStore } from '../data/DataStore'
import { loadSettings } from '../shell/settings'

export const VIENNA = { lat: 48.21, lon: 16.37, place: 'Vienna' } as const

/** Fills fields added after the first release (weather: Vienna, mail rules: empty). Writes only when something changed. */
export async function migrateSettings(store: DataStore, now: () => Date = () => new Date()): Promise<Settings> {
  const current = await loadSettings(store)
  const next: Settings = { ...current }
  let changed = false
  if (!next.weather) {
    next.weather = { ...VIENNA }
    changed = true
  }
  if (!next.mail) {
    next.mail = { alwaysImportant: [], neverImportant: [] }
    changed = true
  }
  if (!changed) return current
  next.updated = now().toISOString()
  const written = await store.write({ frontmatter: settingsSchema.parse(next), body: '' })
  return settingsSchema.parse(written.frontmatter)
}

/** Validated read-modify-write of the single settings entity. */
export async function patchSettings(store: DataStore, mutate: (s: Settings) => Settings, now: () => Date = () => new Date()): Promise<Settings> {
  const current = await loadSettings(store)
  const next = settingsSchema.parse({ ...mutate({ ...current }), updated: now().toISOString() })
  const written = await store.write({ frontmatter: next, body: '' })
  return settingsSchema.parse(written.frontmatter)
}

export { loadSettings }
