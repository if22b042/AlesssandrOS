import { app } from 'electron'

/** FR-SYS-02: apply the autostart setting; development builds never register a login item. */
export function applyAutostart(enabled: boolean): void {
  if (!app.isPackaged) return
  app.setLoginItemSettings({ openAtLogin: enabled })
}
