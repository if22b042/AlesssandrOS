/** Owner: P9. Types of the `watch:*` IPC channels (no node imports: the renderer imports them type-only). */

export interface WatchStatus {
  /** A key exists in the secret store (its value is never sent to the renderer after creation). */
  hasKey: boolean
  /** Local address the watch API answers on, e.g. `http://127.0.0.1:47840`, or null when not running. */
  url: string | null
  /** Why the server is not running. */
  error: string | null
}
