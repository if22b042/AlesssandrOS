import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { IpcChannel, IpcRequest, IpcResponse } from '../shared/ipc/channels'

/** Typed `ipcMain.handle`. Modules call this to register their channels. */
export function handle<C extends IpcChannel>(
  channel: C,
  fn: (payload: IpcRequest<C>, event: IpcMainInvokeEvent) => Promise<IpcResponse<C>> | IpcResponse<C>,
): void {
  ipcMain.handle(channel, (event, payload: IpcRequest<C>) => fn(payload, event))
}
