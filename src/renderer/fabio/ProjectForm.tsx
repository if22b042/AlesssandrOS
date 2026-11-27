import { useState, type FormEvent } from 'react'
import type { Project } from '../../main/wiring/types'
import { Button, Field } from '../ui'
import { errorMessage } from './hooks'

/** Calm text for what main refuses; the zod detail names fields only. */
function formError(e: unknown): string {
  const text = errorMessage(e)
  return /invalid request/.test(text) ? 'Check the fields: a name and an absolute folder are required.' : text
}

export interface ProjectFormProps {
  /** Present when editing. */
  project?: Project
  onSaved: (project: Project) => void
  onCancel: () => void
}

/** Add or edit a project. The folder is typed as an absolute path: main checks that it exists. */
export function ProjectForm({ project, onSaved, onCancel }: ProjectFormProps) {
  const [name, setName] = useState(project?.name ?? '')
  const [folder, setFolder] = useState(project?.folder ?? '')
  const [url, setUrl] = useState(project?.url ?? '')
  const [startCommand, setStartCommand] = useState(project?.startCommand ?? '')
  const [editor, setEditor] = useState(project?.editor ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const fields = { name, folder: folder.trim(), url, startCommand, editor }
    try {
      const saved = project
        ? await window.aos.invoke('projects:update', { ...fields, id: project.id })
        : await window.aos.invoke('projects:add', fields)
      onSaved(saved)
    } catch (err) {
      setError(formError(err))
      setBusy(false)
    }
  }

  return (
    <form className="fab-form" onSubmit={(e) => void submit(e)}>
      <h2>{project ? 'Edit project' : 'Add a project'}</h2>
      <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
      <Field
        label="Folder"
        hint="The full path, for example A:\Documents\my-project."
        value={folder}
        onChange={(e) => setFolder(e.target.value)}
        required
        error={error !== null && /folder/i.test(error) ? error : null}
      />
      <Field label="Website address" hint="Optional. Local or online, starting with http:// or https://." value={url} onChange={(e) => setUrl(e.target.value)} error={error !== null && /url/i.test(error) ? error : null} />
      <Field label="Start command" hint="Optional. Run in the project folder, for example npm run dev." value={startCommand} onChange={(e) => setStartCommand(e.target.value)} />
      <Field label="Editor" hint="Optional. code opens VS Code; any other command name works." value={editor} onChange={(e) => setEditor(e.target.value)} />
      {error !== null && !/folder|url/i.test(error) ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="fab-row">
        <Button type="submit" variant="primary" busy={busy}>
          {project ? 'Save changes' : 'Add project'}
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
