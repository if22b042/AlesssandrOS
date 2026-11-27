import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { HasSecretName } from '../../main/wiring/types'
import type { Settings } from '../../shared/types'
import { Button, Field } from '../ui'

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

async function hasSecret(name: HasSecretName): Promise<boolean> {
  try {
    return await window.aos.invoke('secrets:has', { name })
  } catch {
    return false
  }
}

/** Account sign-ins. Passwords go to the encrypted store and are never read back or shown. */
export function Accounts({ settings, onSettings }: { settings: Settings; onSettings: (s: Settings) => void }) {
  const [gmailAddress, setGmailAddress] = useState(settings.mail?.gmail?.address ?? settings.mail?.gmail?.user ?? '')
  const [gmailPassword, setGmailPassword] = useState('')
  const [fhtwUser, setFhtwUser] = useState(settings.mail?.sogo?.user ?? settings.sogo?.user ?? '')
  const [fhtwPassword, setFhtwPassword] = useState('')
  const [saved, setSaved] = useState({ gmail: false, fhtw: false })
  const [busy, setBusy] = useState<'gmail' | 'fhtw' | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const readSaved = useCallback(
    () => Promise.all([hasSecret('mail.gmail.password'), hasSecret('mail.sogo.password'), hasSecret('sogo.password')]),
    [],
  )
  const refresh = useCallback(async () => {
    const [gmail, mailSogo, sogo] = await readSaved()
    setSaved({ gmail, fhtw: mailSogo && sogo })
  }, [readSaved])

  useEffect(() => {
    let active = true
    void readSaved().then(([gmail, mailSogo, sogo]) => {
      if (active) setSaved({ gmail, fhtw: mailSogo && sogo })
    })
    return () => {
      active = false
    }
  }, [readSaved])

  async function saveGmail(e: FormEvent): Promise<void> {
    e.preventDefault()
    const address = gmailAddress.trim()
    if (address === '') return
    setBusy('gmail')
    setNote(null)
    try {
      const current = await window.aos.invoke('shell:get-settings')
      const mail = { alwaysImportant: [], neverImportant: [], ...current.mail, gmail: { user: address, address } }
      onSettings(await window.aos.invoke('shell:set-settings', { mail }))
      if (gmailPassword !== '') await window.aos.invoke('secrets:set', { name: 'mail.gmail.password', value: gmailPassword })
      setGmailPassword('')
      await refresh()
    } catch (err) {
      setNote(`Gmail was not saved. ${message(err)}`)
    } finally {
      setBusy(null)
    }
  }

  async function saveFhtw(e: FormEvent): Promise<void> {
    e.preventDefault()
    const user = fhtwUser.trim()
    if (user === '') return
    setBusy('fhtw')
    setNote(null)
    try {
      const current = await window.aos.invoke('shell:get-settings')
      const mail = { alwaysImportant: [], neverImportant: [], ...current.mail, sogo: { ...current.mail?.sogo, user } }
      onSettings(await window.aos.invoke('shell:set-settings', { mail, sogo: { user } }))
      if (fhtwPassword !== '') {
        await window.aos.invoke('secrets:set', { name: 'mail.sogo.password', value: fhtwPassword })
        await window.aos.invoke('secrets:set', { name: 'sogo.password', value: fhtwPassword })
      }
      setFhtwPassword('')
      await refresh()
    } catch (err) {
      setNote(`FHTW was not saved. ${message(err)}`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="settings-accounts">
      <h2 className="settings-accounts-title">Accounts</h2>
      <p className="settings-note">Passwords are encrypted for this Windows user and never shown again.</p>

      <form className="settings-group" onSubmit={(e) => void saveGmail(e)} autoComplete="off">
        <h3>Gmail</h3>
        <Field label="Address" type="email" value={gmailAddress} onChange={(e) => setGmailAddress(e.target.value)} />
        <Field
          label="App password"
          type="password"
          autoComplete="new-password"
          hint={saved.gmail ? 'Saved. Type a new one to replace it.' : 'A Google app password, not your normal one.'}
          value={gmailPassword}
          onChange={(e) => setGmailPassword(e.target.value)}
        />
        <Button type="submit" busy={busy === 'gmail'} disabled={gmailAddress.trim() === ''}>
          Save Gmail
        </Button>
      </form>

      <form className="settings-group" onSubmit={(e) => void saveFhtw(e)} autoComplete="off">
        <h3>FHTW mail and calendar</h3>
        <Field label="User name" value={fhtwUser} onChange={(e) => setFhtwUser(e.target.value)} />
        <Field
          label="Password"
          type="password"
          autoComplete="new-password"
          hint={saved.fhtw ? 'Saved. Type a new one to replace it.' : 'Used for the mailbox and the calendar.'}
          value={fhtwPassword}
          onChange={(e) => setFhtwPassword(e.target.value)}
        />
        <Button type="submit" busy={busy === 'fhtw'} disabled={fhtwUser.trim() === ''}>
          Save FHTW
        </Button>
      </form>

      <div className="settings-group">
        <h3>Moodle</h3>
        <p className="settings-note">Moodle signs in once from Umberto. Its password is never stored.</p>
        <a className="settings-link" href="#umberto">
          Sign in to Moodle in Umberto
        </a>
      </div>

      {note !== null ? (
        <p className="settings-error" role="alert">
          {note}
        </p>
      ) : null}
    </div>
  )
}
