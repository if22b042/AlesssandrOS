/** Owner: P8. Types of the `phone:*` IPC channels (no node imports: the renderer imports them type-only). */

export interface PhoneDevice {
  id: string
  name: string
  created: string
  lastSeen: string | null
}

export interface PhoneStatus {
  enabled: boolean
  /** Addresses the server answers on, e.g. `http://192.168.1.20:47831`. Empty when off or without a private network. */
  urls: string[]
  /** The code to type on the phone, while it is valid. */
  pairing: { code: string; expiresAt: string } | null
  devices: PhoneDevice[]
  /** Why the server is not running although it is switched on. */
  error: string | null
}
