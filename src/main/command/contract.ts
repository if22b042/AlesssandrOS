/** Owner: U4. Pure types of the command bar IPC contract (no node imports: the renderer imports them type-only). */
import type { CommandAction } from '../../shared/command'

/** One interpreted action with its plain-words summary. */
export interface Interpretation {
  action: CommandAction
  /** "New block: Run 6 km, tomorrow 07:00-08:00". */
  summary: string
  /** Enter needs a second press (FR-AL-42). */
  confirm: boolean
}

export interface InterpretResponse {
  source: 'fast' | 'model'
  /** `items[0]` is the interpretation; the rest are alternatives that Tab cycles through. */
  items: Interpretation[]
  /** The local model could not be reached; only explicit syntax works. */
  offline: boolean
}

export interface ExecuteRequest {
  action: CommandAction
  raw: string
  /** Set when a pending mail-to-self command is being run: that entity is updated instead of a new one. */
  pendingId?: string
}

export interface ExecuteResponse {
  ok: boolean
  /** Calm, plain-words result. */
  message: string
  /** Id of the saved `command` entity. */
  commandId: string | null
  /** Ctrl+Z can take this back. */
  undoable: boolean
}

export interface UndoResponse {
  ok: boolean
  message: string
}

export interface PendingCommand {
  id: string
  raw: string
}

/** Persona ids and spoken aliases for `open <name>`. */
export const PERSONA_ROUTES: Readonly<Record<string, string>> = {
  home: 'home', today: 'home',
  orazio: 'orazio', calendar: 'orazio', kalender: 'orazio', calendario: 'orazio',
  alessandro: 'alessandro', rituals: 'alessandro', thoughts: 'alessandro',
  umberto: 'umberto', university: 'umberto', uni: 'umberto', study: 'umberto',
  carmine: 'carmine', training: 'carmine', workouts: 'carmine',
  fabio: 'fabio', projects: 'fabio', progetti: 'fabio',
  giacomo: 'giacomo', games: 'giacomo', giochi: 'giacomo', spiele: 'giacomo',
  tito: 'tito', 'screen time': 'tito',
  claudio: 'claudio', chats: 'claudio',
  emilio: 'emilio', mail: 'emilio', email: 'emilio', posta: 'emilio',
  matteo: 'matteo', weather: 'matteo', wetter: 'matteo', meteo: 'matteo',
  settings: 'settings', einstellungen: 'settings', impostazioni: 'settings',
}

/** Apps the bar may start by name: fixed list, no arguments. */
export const KNOWN_APPS: Readonly<Record<string, string>> = {
  calculator: 'calc.exe', rechner: 'calc.exe', calcolatrice: 'calc.exe',
  notepad: 'notepad.exe', editor: 'notepad.exe',
  explorer: 'explorer.exe', files: 'explorer.exe',
  paint: 'mspaint.exe',
  terminal: 'wt.exe',
}
