import type { ActionResult, ProjectView } from '../../main/wiring/types'
import { errorMessage } from './hooks'

/** Runs a project action and turns a thrown error into a calm result. */
export async function runAction(run: () => Promise<ActionResult>): Promise<ActionResult> {
  try {
    return await run()
  } catch (e) {
    return { ok: false, message: errorMessage(e) }
  }
}

export const startProject = (id: string): Promise<ActionResult> => runAction(() => window.aos.invoke('projects:start', { id }))
export const stopProject = (id: string): Promise<ActionResult> => runAction(() => window.aos.invoke('projects:stop', { id }))

/**
 * FR-FAB-03: start the project when it has a start command and is not up, then open the site in the browser.
 * Main only opens addresses on its allow-list (a registered project's own origin qualifies); if it refuses, the
 * address is copied to the clipboard and shown instead.
 */
export async function openSite(view: ProjectView): Promise<ActionResult> {
  const { project } = view
  if (!project.url) return { ok: false, message: 'This project has no website address. Add one with Edit.' }
  if (view.status === 'down' && project.startCommand) {
    const started = await startProject(project.id)
    if (!started.ok) return started
  }
  try {
    await window.aos.invoke('shell:open-external', { url: project.url })
    return { ok: true, message: `Opened ${project.url} in your browser.` }
  } catch {
    let copied = false
    try {
      await navigator.clipboard.writeText(project.url)
      copied = true
    } catch {
      // the address is shown either way
    }
    return { ok: true, message: `Ready at ${project.url}. ${copied ? 'The address is copied: paste it into your browser.' : 'Copy the address into your browser.'}` }
  }
}
