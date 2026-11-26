export interface SteamFs {
  readFile(path: string): Promise<string>
  readdir(path: string): Promise<string[]>
  exists(path: string): Promise<boolean>
}

export type ReadRegistry = (key: string, value: string) => Promise<string | null>

export interface SteamGame {
  appId: string
  name: string
  installDir: string
  library: string
  sizeOnDisk?: number
  lastPlayed?: string
}

export interface ManualGame {
  id: string
  name: string
  exePath: string
  cover?: string
}

export interface GameEntry {
  id: string
  name: string
  source: 'steam' | 'manual'
  appId?: string
  installDir?: string
  library?: string
  sizeOnDisk?: number
  lastPlayed?: string
  exePath?: string
  cover: string | null
  launch: string
}

export interface ListGamesResult {
  games: GameEntry[]
  problems: string[]
}

export interface ListGamesDeps {
  fs: SteamFs
  readRegistry: ReadRegistry
  manualGames?: ManualGame[]
}
