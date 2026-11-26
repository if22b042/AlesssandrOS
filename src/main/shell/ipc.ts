import { CHANNELS } from '../../shared/ipc/channels'
import type { Settings } from '../../shared/types'
import type { DataStore } from '../data/DataStore'
import { handle } from '../ipc'
import { loadSettings, updateSettings } from './settings'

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
  handle(CHANNELS.shell.hide, async () => {
    ;(control ?? state.control)?.hide()
  })
}
