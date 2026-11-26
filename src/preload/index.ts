import { contextBridge, ipcRenderer } from 'electron'
import { ALL_CHANNELS, ALL_EVENTS, type AosApi } from '../shared/ipc/channels'

const api: AosApi = {
  invoke: (channel, payload) => {
    if (!ALL_CHANNELS.includes(channel)) {
      return Promise.reject(new Error(`unknown IPC channel: ${channel}`))
    }
    return ipcRenderer.invoke(channel, payload)
  },
  on: (event, callback) => {
    if (!ALL_EVENTS.includes(event)) throw new Error(`unknown IPC event: ${event}`)
    const listener = (_event: unknown, payload: Parameters<typeof callback>[0]): void => callback(payload)
    ipcRenderer.on(event, listener)
    return () => {
      ipcRenderer.removeListener(event, listener)
    }
  },
}

contextBridge.exposeInMainWorld('aos', api)
