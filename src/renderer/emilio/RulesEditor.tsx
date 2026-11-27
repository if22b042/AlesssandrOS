import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '../ui'
import { parseRuleList } from './model'

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Always/never important lists, stored in `settings.mail`. */
export function RulesEditor() {
  const [always, setAlways] = useState('')
  const [never, setNever] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    window.aos.invoke('shell:get-settings').then(
      (s) => {
        if (!active) return
        setAlways((s.mail?.alwaysImportant ?? []).join('\n'))
        setNever((s.mail?.neverImportant ?? []).join('\n'))
        setLoaded(true)
      },
      (e: unknown) => {
        if (active) setNote(message(e))
      },
    )
    return () => {
      active = false
    }
  }, [])

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault()
    setBusy(true)
    setNote(null)
    try {
      const current = await window.aos.invoke('shell:get-settings')
      const updated = await window.aos.invoke('shell:set-settings', {
        mail: { ...current.mail, alwaysImportant: parseRuleList(always), neverImportant: parseRuleList(never) },
      })
      setAlways((updated.mail?.alwaysImportant ?? []).join('\n'))
      setNever((updated.mail?.neverImportant ?? []).join('\n'))
      setNote('Rules saved. They apply to mail from the next sync.')
    } catch (err) {
      setNote(message(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="rules" onSubmit={(e) => void save(e)}>
      <h2>Rules</h2>
      <p className="emilio-quiet">One entry per line: a sender address, a domain, or a word in the subject. These win over the model.</p>
      <div className="rules-grid">
        <div className="field">
          <label className="field-label" htmlFor="rules-always">
            Always important
          </label>
          <textarea id="rules-always" className="rules-input" rows={5} value={always} disabled={!loaded} onChange={(e) => setAlways(e.target.value)} />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="rules-never">
            Never important
          </label>
          <textarea id="rules-never" className="rules-input" rows={5} value={never} disabled={!loaded} onChange={(e) => setNever(e.target.value)} />
        </div>
      </div>
      <div className="rules-actions">
        <Button type="submit" busy={busy} disabled={!loaded}>
          Save rules
        </Button>
        {note !== null ? (
          <p className="emilio-quiet" role="status">
            {note}
          </p>
        ) : null}
      </div>
    </form>
  )
}
