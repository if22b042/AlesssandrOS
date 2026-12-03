import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { Settings as SettingsEntity } from '../../shared/types'
import { Button, ErrorState, Field, Skeleton, Switch } from '../ui'
import { DataSafety } from '../history'
import { Accounts } from './Accounts'
import { Phone } from './Phone'
import { Watch } from './Watch'
import './settings.css'

type Patch = Partial<Omit<SettingsEntity, 'id' | 'type' | 'created' | 'updated' | 'device'>>

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function Settings() {
  const [settings, setSettings] = useState<SettingsEntity | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [hotkey, setHotkey] = useState('')
  const [model, setModel] = useState('')
  const [entry, setEntry] = useState('')
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let active = true
    window.aos
      .invoke('shell:get-settings')
      .then((loaded) => {
        if (!active) return
        setSettings(loaded)
        setHotkey(loaded.escapeHotkey)
        setModel(loaded.localModel)
        setLoadError(null)
      })
      .catch((e: unknown) => {
        if (active) setLoadError(message(e))
      })
    return () => {
      active = false
    }
  }, [tick])

  const save = useCallback(async (key: string, patch: Patch): Promise<void> => {
    setSaving(key)
    setSaveError(null)
    try {
      const updated = await window.aos.invoke('shell:set-settings', patch)
      setSettings(updated)
      setHotkey(updated.escapeHotkey)
      setModel(updated.localModel)
    } catch (e) {
      setSaveError(message(e))
    } finally {
      setSaving(null)
    }
  }, [])

  function addExclusion(e: FormEvent): void {
    e.preventDefault()
    const value = entry.trim()
    if (!settings || value === '' || settings.titoExclude.some((x) => x.toLowerCase() === value.toLowerCase())) return
    setEntry('')
    void save('exclude', { titoExclude: [...settings.titoExclude, value] })
  }

  return (
    <section className="screen-body settings">
      <header className="screen-head">
        <h1>Settings</h1>
      </header>

      {loadError !== null ? (
        <ErrorState title="Settings did not load." detail={loadError} onRetry={() => setTick((n) => n + 1)} />
      ) : settings === null ? (
        <div className="settings-skeleton">
          <Skeleton width="14rem" height="2.75rem" />
          <Skeleton width="28rem" height="2.75rem" />
          <Skeleton width="28rem" height="2.75rem" />
        </div>
      ) : (
        <>
          <div className="settings-group">
            <h2>Startup</h2>
            <Switch
              label="Start with Windows"
              checked={settings.autostart}
              disabled={saving === 'autostart'}
              onChange={(checked) => void save('autostart', { autostart: checked })}
            />
          </div>

          <form
            className="settings-group"
            onSubmit={(e) => {
              e.preventDefault()
              void save('hotkey', { escapeHotkey: hotkey.trim() })
            }}
          >
            <h2>Escape hotkey</h2>
            <Field
              label="Hotkey in effect"
              hint="Hides the app to the tray from anywhere. Windows can reserve a combination; the one in effect is shown here."
              value={hotkey}
              onChange={(e) => setHotkey(e.target.value)}
            />
            <Button type="submit" busy={saving === 'hotkey'} disabled={hotkey.trim() === '' || hotkey.trim() === settings.escapeHotkey}>
              Save hotkey
            </Button>
          </form>

          <form
            className="settings-group"
            onSubmit={(e) => {
              e.preventDefault()
              void save('model', { localModel: model.trim() })
            }}
          >
            <h2>Local model</h2>
            <Field label="Model name" hint="The model your local AI runtime serves." value={model} onChange={(e) => setModel(e.target.value)} />
            <Button type="submit" busy={saving === 'model'} disabled={model.trim() === '' || model.trim() === settings.localModel}>
              Save model
            </Button>
          </form>

          <div className="settings-group">
            <h2>Tito exclude list</h2>
            <p className="settings-note">Windows and programs Tito never records.</p>
            {settings.titoExclude.length === 0 ? (
              <p className="settings-note">Nothing excluded.</p>
            ) : (
              <ul className="exclude-list">
                {settings.titoExclude.map((item) => (
                  <li key={item} className="exclude-item">
                    <span className="exclude-name">{item}</span>
                    <Button
                      variant="quiet"
                      disabled={saving === 'exclude'}
                      aria-label={`Remove ${item}`}
                      onClick={() => void save('exclude', { titoExclude: settings.titoExclude.filter((x) => x !== item) })}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <form className="exclude-add" onSubmit={addExclusion}>
              <Field label="Add a program or window title" value={entry} onChange={(e) => setEntry(e.target.value)} />
              <Button type="submit" disabled={entry.trim() === '' || saving === 'exclude'}>
                Add
              </Button>
            </form>
          </div>

          <Accounts settings={settings} onSettings={setSettings} />

          <Phone />

          <Watch settings={settings} onSettings={setSettings} />

          <DataSafety settings={settings} onSettings={setSettings} />

          {saveError !== null ? (
            <p className="settings-error" role="alert">
              {saveError}
            </p>
          ) : null}
        </>
      )}
    </section>
  )
}
