import { useState } from 'react'
import type { ActionResult, ProjectView } from '../../main/wiring/types'
import { Button } from '../ui'
import { errorMessage, useRequest } from './hooks'

const HOME = 'home'

/** Picker of known projects plus the home folder; starts Claude there in a terminal. */
export function StartClaude() {
  const projects = useRequest<ProjectView[]>(() => window.aos.invoke('projects:list'), 'projects')
  // The home folder is the parent of ~/.claude, which the setup scan reports.
  const home = useRequest<string>(
    () => window.aos.invoke('claudio:setup').then((s) => s.claudeHome.replace(/[\\/]+\.claude[\\/]*$/, '')),
    'home',
  )
  const [pick, setPick] = useState(HOME)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const list = projects.load.state === 'ready' ? projects.load.data.map((p) => p.project) : []
  const homeFolder = home.load.state === 'ready' ? home.load.data : null

  async function start(): Promise<void> {
    const folder = pick === HOME ? homeFolder : pick
    if (folder === null) return
    setBusy(true)
    setResult(null)
    try {
      const r: ActionResult = await window.aos.invoke('claudio:start', { folder })
      setResult({ ok: r.ok, text: r.message })
    } catch (e) {
      setResult({ ok: false, text: errorMessage(e).replace(/^claudio:start: /, '') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="cl-start">
      <div className="cl-start-row">
        <label className="cl-labelled">
          <span className="field-label">Start Claude in</span>
          <select className="field-input" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value={HOME}>Home folder</option>
            {list.map((p) => (
              <option key={p.id} value={p.folder}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <Button variant="primary" busy={busy} disabled={pick === HOME && homeFolder === null} onClick={() => void start()}>
          Start Claude
        </Button>
      </div>
      {result !== null ? (
        <p className={result.ok ? 'cl-note' : 'field-error'} role={result.ok ? 'status' : 'alert'}>
          {result.text}
        </p>
      ) : null}
    </div>
  )
}
