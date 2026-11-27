import { useEffect, useState, type FormEvent } from 'react'
import { isPairingCode, normalizeAddress } from '../lib/address'
import { ApiError, PcClient } from '../lib/api'
import { openUsageSettings, usagePort } from '../lib/native'
import { isPaired } from '../lib/settings'
import { useApp } from '../state'
import { Button, Field, Note, Segmented, Switch } from '../ui'

export function Pair() {
  const { settings, update, sync } = useApp()
  const [address, setAddress] = useState(settings.baseUrl ?? '')
  const [code, setCode] = useState('')
  const [name, setName] = useState(settings.deviceName)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [access, setAccess] = useState<boolean | null>(null)

  useEffect(() => {
    let live = true
    const check = (): void => void usagePort.hasAccess().then((g) => live && setAccess(g)).catch(() => live && setAccess(false))
    check()
    document.addEventListener('visibilitychange', check)
    return () => {
      live = false
      document.removeEventListener('visibilitychange', check)
    }
  }, [])

  async function pair(e: FormEvent): Promise<void> {
    e.preventDefault()
    const base = normalizeAddress(address)
    if (!base) {
      setMessage('Use the address shown on the PC: a home network or Tailscale address like 192.168.1.20.')
      return
    }
    if (!isPairingCode(code)) {
      setMessage('The code has 6 digits.')
      return
    }
    setBusy(true)
    setMessage(null)
    try {
      const client = new PcClient({ baseUrl: base })
      await client.ping()
      const paired = await client.pair(code, name.trim() || 'My phone')
      update({ baseUrl: base, token: paired.token, deviceName: name.trim() || 'My phone' })
      setCode('')
    } catch (err) {
      setMessage(err instanceof ApiError ? (err.kind === 'offline' ? 'The PC did not answer. Is it on, with "Allow my phone to sync" switched on?' : err.message) : 'Pairing failed.')
    } finally {
      setBusy(false)
    }
  }

  if (!isPaired(settings)) {
    return (
      <section className="screen">
        <h1>Pair</h1>
        <p className="lead">On the PC open Settings, switch on "Allow my phone to sync", then press "Show pairing code".</p>
        <form className="stack" onSubmit={(e) => void pair(e)}>
          <Field id="pc-address" label="PC address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="192.168.1.20" inputMode="url" autoCapitalize="none" autoCorrect="off" hint="Shown under the switch in Settings." />
          <Field id="pc-code" label="Pairing code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" hint="Valid for 5 minutes." />
          <Field id="pc-name" label="Name of this phone" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
          <Button type="submit" variant="primary" busy={busy}>
            Pair
          </Button>
        </form>
        {message ? <Note tone="error">{message}</Note> : null}
      </section>
    )
  }

  return (
    <section className="screen">
      <h1>Pair</h1>
      <p className="lead">
        Paired with {settings.baseUrl} as {settings.deviceName}.
      </p>

      <div className="list-block">
        <h2>Morning alarm</h2>
        <p>Sets the alarm one hour before your first block tomorrow, after each sync. Off until you switch it on.</p>
        <Switch label="Set my alarm from the plan" checked={settings.alarmFromPlan} onChange={(v) => update({ alarmFromPlan: v })} />
        {settings.alarmFromPlan ? (
          <Segmented
            label="Where the alarm rings"
            value={settings.alarmMode}
            options={[
              { value: 'manager', label: 'In this app' },
              { value: 'clock-app', label: 'In the clock app' },
            ]}
            onChange={(v) => update({ alarmMode: v })}
          />
        ) : null}
        {settings.alarmFromPlan && settings.alarmMode === 'clock-app' ? <p className="note">The clock app keeps every alarm it receives. This app cannot remove old ones, so "In this app" is tidier.</p> : null}
      </div>

      <div className="list-block">
        <h2>Phone screen time</h2>
        <p>Sends the minutes per app for each day to your PC, where Tito keeps them private. No window titles, no content. Android needs your permission first: Usage access.</p>
        <Switch label="Send phone screen time to the PC" checked={settings.usageUpload} onChange={(v) => update({ usageUpload: v })} />
        {settings.usageUpload ? (
          access === true ? (
            <p className="note">Usage access is on.</p>
          ) : (
            <div className="stack">
              <Note tone="error">Usage access is off, so nothing is sent.</Note>
              <Button onClick={() => void openUsageSettings()}>Open Usage access settings</Button>
            </div>
          )
        ) : null}
      </div>

      <div className="list-block">
        <h2>This pairing</h2>
        <div className="row">
          <Button onClick={() => void sync()}>Sync now</Button>
          <Button
            variant="quiet"
            onClick={() => {
              update({ token: null, baseUrl: null, alarmFromPlan: false, usageUpload: false })
              setMessage('This phone forgot the PC. Revoke it in the PC Settings too.')
            }}
          >
            Unpair
          </Button>
        </div>
        {message ? <Note>{message}</Note> : null}
      </div>
    </section>
  )
}
