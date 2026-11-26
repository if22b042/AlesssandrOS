import { deflateSync } from 'node:zlib'
import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from 'electron'
import type { TitoState } from '../../tito/TitoRecorder'

/** FR-SYS-03: the tray exists for the whole run and is the only way to quit. */
export interface TrayActions {
  show(): void
  quit(): void
  pauseTito(): void
  resumeTito(): void
  titoState(): TitoState
}

// Minimal PNG encoder (RGBA, no filter, no interlace): the icon is generated in code,
// so no binary asset is added to the repository.
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Buffer): number {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(kind: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(kind, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([length, body, crc])
}

/** A filled blue circle with a transparent background. */
export function iconPng(size: number): Buffer {
  const stride = size * 4 + 1
  const pixels = Buffer.alloc(stride * size)
  const radius = size / 2 - 0.5
  for (let y = 0; y < size; y++) {
    const row = y * stride
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - size / 2
      const dy = y + 0.5 - size / 2
      const i = row + 1 + x * 4
      pixels[i] = 0x3a
      pixels[i + 1] = 0x7b
      pixels[i + 2] = 0xd5
      pixels[i + 3] = dx * dx + dy * dy <= radius * radius ? 0xff : 0
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** The context menu for the current Tito state; the Pause/Resume item toggles and `refresh` rebuilds the menu. */
export function trayMenuTemplate(actions: TrayActions, refresh: () => void): MenuItemConstructorOptions[] {
  const state = actions.titoState()
  const tito: MenuItemConstructorOptions[] =
    state === 'paused'
      ? [
          { label: 'Tito: paused', enabled: false },
          { label: 'Resume Tito', click: () => { actions.resumeTito(); refresh() } },
        ]
      : state === 'running'
        ? [
            { label: 'Tito: running', enabled: false },
            { label: 'Pause Tito', click: () => { actions.pauseTito(); refresh() } },
          ]
        : [{ label: 'Tito: not running', enabled: false }]
  return [
    { label: 'Show', click: () => actions.show() },
    { label: 'Command bar (coming soon)', enabled: false },
    ...tito,
    { type: 'separator' },
    { label: 'Quit', click: () => actions.quit() },
  ]
}

export function createTray(actions: TrayActions): Tray {
  const icon = nativeImage.createFromBuffer(iconPng(16), { scaleFactor: 1 })
  icon.addRepresentation({ scaleFactor: 2, buffer: iconPng(32) })
  const tray = new Tray(icon)
  tray.setToolTip('AlessandrOS')
  let shown: TitoState | undefined
  const refresh = (): void => {
    shown = actions.titoState()
    tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate(actions, refresh)))
  }
  refresh()
  // Tito can also be paused from the app; refresh the label when the pointer reaches the icon.
  tray.on('mouse-move', () => {
    if (actions.titoState() !== shown) refresh()
  })
  tray.on('click', () => actions.show())
  return tray
}
