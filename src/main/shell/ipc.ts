import { CHANNELS } from '../../shared/ipc/channels'
import type { Settings } from '../../shared/types'
import type { DataStore } from '../data/DataStore'
import { handle } from '../ipc'
import { loadSettings, updateSettings } from './settings'

const EDIT_ACTIONS = ['cut', 'copy', 'paste', 'selectAll'] as const
type EditAction = (typeof EDIT_ACTIONS)[number]

export function isEditAction(value: string): value is EditAction {
  return (EDIT_ACTIONS as readonly string[]).includes(value)
}

/** Runs a clipboard/selection command on the window that asked (the generic right-click menu, renderer side). */
export function editCommand(contents: Pick<Electron.WebContents, EditAction>, action: EditAction): void {
  contents[action]()
}

/** Runtime link between the IPC handlers and the running window/hotkeys/autostart. */
export interface ShellControl {
  hide(): void
  applySettings(settings: Settings): Promise<Settings | void> | Settings | void
}

const state: { store?: DataStore; control?: ShellControl } = {}

export function setShellState(store: DataStore, control: ShellControl): void {
  state.store = store
  state.control = control
}

export function clearShellState(): void {
  delete state.store
  delete state.control
}

function storeOf(explicit?: DataStore): DataStore {
  const store = explicit ?? state.store
  if (!store) throw new Error('shell has not been started')
  return store
}

/** Registers the `shell:*` handlers. The store/control may also be supplied by `startShell`. */
export function registerShell(storeOrDeps?: DataStore | { store: DataStore }, control?: ShellControl): void {
  const explicit = storeOrDeps && 'store' in storeOrDeps ? storeOrDeps.store : storeOrDeps
  if (control) state.control = control

  handle(CHANNELS.shell.getSettings, async () => loadSettings(storeOf(explicit)))
  handle(CHANNELS.shell.setSettings, async (patch) => {
    const settings = await updateSettings(storeOf(explicit), patch)
    const applied = await (control ?? state.control)?.applySettings(settings)
    return applied ?? settings
  })
  handle(CHANNELS.shell.edit, (payload, event) => {
    const action = (payload as { action?: unknown } | null)?.action
    if (typeof action !== 'string' || !isEditAction(action)) throw new Error('shell:edit: unknown action')
    editCommand(event.sender, action)
  })
  handle(CHANNELS.shell.hide, async () => {
    ;(control ?? state.control)?.hide()
  })
}
