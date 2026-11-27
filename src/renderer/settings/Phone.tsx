import { useCallback, useEffect, useState } from 'react'
import type { PhoneStatus } from '../../main/sync/types'
import { Button, Skeleton, Switch } from '../ui'
import './phone.css'

const POLL_MS = 10_000

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function timeLeft(expiresAt: string, now: number): string {
  const s = Math.max(0, Math.round((Date.parse(expiresAt) - now) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function seen(iso: string | null): string {
  return iso === null ? 'Never connected' : `Last seen ${new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`
}

/** Settings, Phone: the sync switch, pairing code and paired phones (P8). */
export function Phone() {
  const [status, setStatus] = useState<PhoneStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const run = useCallback(async (key: string, task: () => Promise<PhoneStatus>): Promise<void> => {
    setBusy(key)
    try {
      setStatus(await task())
      setError(null)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(null)
    }
  }, [])

  useEffect(() => {
    let active = true
    const load = (): void => {
      window.aos
        .invoke('phone:status')
        .then((s) => {
          if (active) setStatus(s)
        })
        .catch((e: unknown) => {
          if (active) setError(message(e))
        })
    }
    load()
    const poll = setInterval(load, POLL_MS)
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      active = false
      clearInterval(poll)
      clearInterval(tick)
    }
  }, [])

  const pairing = status?.pairing && Date.parse(status.pairing.expiresAt) > now ? status.pairing : null

  return (
    <section className="phone-group" aria-labelledby="phone-title">
      <h2 id="phone-title">Phone</h2>
      {status === null ? (
        error === null ? <Skeleton width="20rem" height="2.75rem" /> : null
      ) : (
        <>
          <Switch
            label="Allow my phone to sync"
            checked={status.enabled}
            disabled={busy !== null}
            onChange={(enabled) => void run('enabled', () => window.aos.invoke('phone:set-enabled', { enabled }))}
          />
          <p className="settings-note">
            Off by default. When on, this PC answers only on your home network and Tailscale, and only to phones you pair. Outside home, use Tailscale: it encrypts the traffic.
          </p>

          {status.enabled && status.error !== null ? (
            <p className="phone-error" role="alert">
              {status.error}
            </p>
          ) : null}

          {status.enabled && status.urls.length > 0 ? (
            <>
              <p>Type one of these addresses on the phone:</p>
              <ul className="phone-addresses">
                {status.urls.map((url) => (
                  <li key={url} className="phone-address">
                    {url}
                  </li>
                ))}
              </ul>
              {pairing ? (
                <>
                  <p className="phone-code" aria-label={`Pairing code ${pairing.code.split('').join(' ')}`}>
                    {pairing.code}
                  </p>
                  <p className="phone-left">Valid for {timeLeft(pairing.expiresAt, now)}</p>
                </>
              ) : null}
              <Button busy={busy === 'code'} onClick={() => void run('code', () => window.aos.invoke('phone:new-code'))}>
                {pairing ? 'New code' : 'Show pairing code'}
              </Button>
            </>
          ) : null}

          {status.devices.length === 0 ? (
            <p className="settings-note">No phone is paired.</p>
          ) : (
            <ul className="phone-devices">
              {status.devices.map((d) => (
                <li key={d.id} className="phone-device">
                  <span>
                    <span className="phone-device-name">{d.name}</span>
                    <br />
                    <span className="phone-device-seen">{seen(d.lastSeen)}</span>
                  </span>
                  <Button
                    variant="quiet"
                    disabled={busy !== null}
                    aria-label={`Revoke ${d.name}`}
                    onClick={() => void run('revoke', () => window.aos.invoke('phone:revoke', { id: d.id }))}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {error !== null ? (
        <p className="phone-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}
