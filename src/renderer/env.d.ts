import type { AosApi } from '../shared/ipc/channels'

declare global {
  interface Window {
    aos: AosApi
  }
}
