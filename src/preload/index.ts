import { contextBridge, ipcRenderer } from 'electron'
import { ALL_CHANNELS, type AosApi } from '../shared/ipc/channels'

const api: AosApi = {
  invoke: (channel, payload) => {
    if (!ALL_CHANNELS.includes(channel)) {
      return Promise.reject(new Error(`unknown IPC channel: ${channel}`))
    }
    return ipcRenderer.invoke(channel, payload)
  },
}

contextBridge.exposeInMainWorld('aos', api)
