import { useEffect, useState } from 'react'
import type { Settings } from '../../shared/types'

/** FR-SYS-05/06, FR-SYS-10: unstyled skeleton until the design pass. */
const PERSONAS = ['Orazio', 'Alessandro', 'Tito'] as const
type EditableSettings = Partial<Omit<Settings, 'id' | 'type' | 'created' | 'updated' | 'device'>>

function greeting(hour: number): string {
  return hour < 12 ? 'Buongiorno' : 'Buonasera'
}

function formatToday(now: Date): string {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now)
}

export function Home() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [hotkey, setHotkey] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void window.aos
      .invoke('shell:get-settings')
      .then((loaded) => {
        if (!active) return
        setSettings(loaded)
        setHotkey(loaded.escapeHotkey)
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      active = false
    }
  }, [])

  async function save(patch: EditableSettings): Promise<void> {
    try {
      const updated = await window.aos.invoke('shell:set-settings', patch)
      setSettings(updated)
      setHotkey(updated.escapeHotkey)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <main>
      <h1>{greeting(new Date().getHours())}, Alessandro</h1>
      <p>{formatToday(new Date())}</p>

      <section>
        <h2>Personas</h2>
        <ul>
          {PERSONAS.map((persona) => (
            <li key={persona}>{persona}</li>
          ))}
        </ul>
      </section>

      <section>
        <h2>Settings</h2>
        {settings === null ? (
          <p>Loading settings…</p>
        ) : (
          <div>
            <label>
              <input
                type="checkbox"
                checked={settings.autostart}
                onChange={(e) => void save({ autostart: e.target.checked })}
              />
              Start with Windows
            </label>
            <div>
              <label htmlFor="escape-hotkey">Escape hotkey</label>{' '}
              <input id="escape-hotkey" value={hotkey} onChange={(e) => setHotkey(e.target.value)} />
              <button type="button" onClick={() => void save({ escapeHotkey: hotkey })}>
                Save
              </button>
            </div>
          </div>
        )}
        {error !== null && <p role="alert">{error}</p>}
      </section>
    </main>
  )
}
