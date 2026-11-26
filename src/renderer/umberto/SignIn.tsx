import { useEffect, useState, type FormEvent } from 'react'
import { Button, Field } from '../ui'
import { DEFAULT_MOODLE_URL, normalizeMoodleUrl, signInErrorText } from './model'

export interface SignInProps {
  /** Called after Moodle accepted the sign-in. */
  onSignedIn: () => void
  /** Shown above the form when the stored key stopped working. */
  expired?: boolean
}

export function SignIn({ onSignedIn, expired = false }: SignInProps) {
  const [url, setUrl] = useState(DEFAULT_MOODLE_URL)
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [urlError, setUrlError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    window.aos.invoke('shell:get-settings').then(
      (s) => {
        if (!active) return
        if (s.moodle?.baseUrl) setUrl(s.moodle.baseUrl)
        if (s.moodle?.user) setUser(s.moodle.user)
      },
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [])

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    const baseUrl = normalizeMoodleUrl(url)
    if (baseUrl === null) {
      setUrlError('Use the https address of your Moodle')
      return
    }
    setUrlError(null)
    setError(null)
    setBusy(true)
    try {
      await window.aos.invoke('shell:set-settings', { moodle: { baseUrl, user: user.trim() } })
      await window.aos.invoke('moodle:sign-in', { user: user.trim(), password })
      setPassword('')
      onSignedIn()
    } catch (err) {
      setError(signInErrorText(err))
    } finally {
      setPassword('')
      setBusy(false)
    }
  }

  return (
    <form className="umb-signin" onSubmit={(e) => void submit(e)}>
      <h2>{expired ? 'Sign in to Moodle again' : 'Sign in to Moodle'}</h2>
      <p className="umb-note">Only an access key is kept, encrypted on this PC. Your password is used once and never stored.</p>
      <Field label="Moodle address" value={url} error={urlError} onChange={(e) => setUrl(e.target.value)} autoComplete="url" inputMode="url" />
      <Field label="Username" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" />
      <Field label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" error={error} />
      <Button type="submit" variant="primary" busy={busy} disabled={user.trim() === '' || password === ''}>
        Sign in
      </Button>
    </form>
  )
}
