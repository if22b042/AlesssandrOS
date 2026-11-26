import type { BrowserWindow } from 'electron'
import { CHANNELS, EVENTS } from '../../shared/ipc/channels'
import type { EntityType } from '../../shared/types'
import { handle } from '../ipc'
import type { DataStore } from './DataStore'
import { isEntityType } from './folders'

function assertType(type: unknown): asserts type is EntityType {
  if (!isEntityType(type)) throw new Error(`Invalid entity type "${String(type)}"`)
}

/** Registers the `data:*` handlers. Paths are validated again inside the store (folder, `..`, extension). */
export function registerData(store: DataStore): void {
  handle(CHANNELS.data.read, async ({ type, id }) => {
    assertType(type)
    return store.read(type, String(id))
  })
  handle(CHANNELS.data.write, (file) => store.write(file))
  handle(CHANNELS.data.list, async ({ type, filter }) => {
    assertType(type)
    return store.list(type, filter)
  })
  handle(CHANNELS.data.delete, async ({ type, id }) => {
    assertType(type)
    return store.delete(type, String(id))
  })
  handle(CHANNELS.data.rebuildIndex, () => store.rebuildIndex())
}

/** Forwards every DataStore change to the window (`data:changed`). Returns the unsubscribe function. */
export function registerDataEvents(store: DataStore, getWindow: () => BrowserWindow | undefined): () => void {
  return store.watch((change) => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(EVENTS.dataChanged, change)
  })
}
