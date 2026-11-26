import { globalShortcut } from 'electron'

/** FR-SYS-04 / BR-07: one escape hotkey, with a fallback for accelerators Windows reserves. */
export const DEFAULT_HOTKEY = 'Super+Escape'
export const FALLBACK_HOTKEY = 'Control+Alt+H'

/** Returns the accelerator that is actually registered, or undefined when none could be registered. */
export function registerHotkey(accelerator: string, onTrigger: () => void): string | undefined {
  const attempts = accelerator === FALLBACK_HOTKEY ? [accelerator] : [accelerator, FALLBACK_HOTKEY]
  for (let i = 0; i < attempts.length; i++) {
    const key = attempts[i]!
    if (i > 0) console.warn(`[shell] could not register "${accelerator}", falling back to ${FALLBACK_HOTKEY}`)
    try {
      if (globalShortcut.register(key, onTrigger)) return key
    } catch (error) {
      console.warn(`[shell] registering "${key}" failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  console.warn(`[shell] fallback hotkey "${FALLBACK_HOTKEY}" could not be registered`)
  return undefined
}

export function unregisterHotkey(accelerator: string): void {
  try {
    globalShortcut.unregister(accelerator)
  } catch {
    /* an already-unregistered shortcut is harmless */
  }
}
