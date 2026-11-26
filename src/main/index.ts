import { hostname } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import { createDataStore } from './data'
import { registerData } from './data/ipc'

/**
 * Module registry: each bundle adds ONE line here to register its IPC handlers.
 * e.g. `registerData()` (B1), `registerHistory()` (B2), `registerShell()` (B3), `registerAi()` (B6).
 */
async function registerModules(): Promise<void> {
  registerData(await createDataStore({ root: dataRoot(), device: (process.env['AOS_DEVICE'] ?? hostname()).toLowerCase() }))
}

function dataRoot(): string {
  const fromEnv = process.env['AOS_DATA_DIR']
  if (fromEnv) return fromEnv
  return app.isPackaged ? 'A:\\Documents\\AlessandrOS-data' : join(app.getAppPath(), '.dev-data')
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

void app.whenReady().then(async () => {
  await registerModules()
  createWindow()
})

app.on('window-all-closed', () => {
  app.quit()
})
