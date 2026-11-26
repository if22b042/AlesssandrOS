import { describe, expect, it } from 'vitest'
import {
  coverArt,
  installedGames,
  launchUrl,
  listGames,
  parseRegValue,
  parseVdf,
  steamLibraries,
  steamRoot,
  validateManualGame,
} from '../../../src/main/games/index'
import type { SteamFs } from '../../../src/main/games/types'

function normalizeKey(p: string): string {
  return p.replace(/\//g, '\\').toLowerCase()
}

function createFs(files: Record<string, string>, dirs: Record<string, string[]> = {}): SteamFs {
  const fileMap = new Map<string, string>()
  for (const [k, v] of Object.entries(files)) fileMap.set(normalizeKey(k), v)
  const dirMap = new Map<string, string[]>()
  for (const [k, v] of Object.entries(dirs)) dirMap.set(normalizeKey(k), v)
  return {
    async readFile(p: string): Promise<string> {
      const v = fileMap.get(normalizeKey(p))
      if (v === undefined) throw new Error(`ENOENT: ${p}`)
      return v
    },
    async readdir(p: string): Promise<string[]> {
      const v = dirMap.get(normalizeKey(p))
      if (v === undefined) throw new Error(`ENOENT: ${p}`)
      return v
    },
    async exists(p: string): Promise<boolean> {
      return fileMap.has(normalizeKey(p))
    },
  }
}

describe('parseVdf', () => {
  it('parses nested objects and quoted keys/values', () => {
    const vdf = `
"root"
{
  "name" "Test"
  "nested"
  {
    "inner" "value"
  }
}`
    expect(parseVdf(vdf)).toEqual({
      root: {
        name: 'Test',
        nested: { inner: 'value' },
      },
    })
  })

  it('ignores // comments', () => {
    const vdf = `
 // top comment
"root"
{
  // comment inside
  "key" "value" // trailing comment
  "other" "v2"
}`
    expect(parseVdf(vdf)).toEqual({ root: { key: 'value', other: 'v2' } })
  })

  it('handles escaped quotes and backslashes', () => {
    const vdf = `
"root"
{
  "path" "C:\\\\Games\\\\Steam"
  "quote" "say \\"hi\\""
}`
    expect(parseVdf(vdf)).toEqual({
      root: {
        path: 'C:\\Games\\Steam',
        quote: 'say "hi"',
      },
    })
  })

  it('keeps unknown escapes as backslash+char and maps \\n and \\t', () => {
    const vdf = '"root" { "path" "D:\\Games" "nl" "a\\n" "tb" "a\\t" }'
    expect(parseVdf(vdf)).toEqual({
      root: {
        path: 'D:\\Games',
        nl: 'a\n',
        tb: 'a\t',
      },
    })
  })

  it('strips a leading UTF-8 BOM', () => {
    const vdf = '\uFEFF"root" { "key" "value" }'
    expect(parseVdf(vdf)).toEqual({ root: { key: 'value' } })
  })

  it('collects repeated keys into arrays', () => {
    const vdf = `
"root"
{
  "item" "a"
  "item" "b"
}`
    expect(parseVdf(vdf)).toEqual({ root: { item: ['a', 'b'] } })
  })

  it('throws on unterminated string', () => {
    expect(() => parseVdf('"root" { "key" "unterminated }')).toThrow()
  })
})

describe('parseRegValue', () => {
  it('parses reg query output', () => {
    const output = `
HKEY_CURRENT_USER\\Software\\Valve\\Steam
    SteamPath    REG_SZ    C:\\Program Files (x86)\\Steam
    SteamExe     REG_SZ    C:\\Program Files (x86)\\Steam\\steam.exe

End of search: 1 match(es) found.
`
    expect(parseRegValue(output, 'SteamPath')).toBe('C:\\Program Files (x86)\\Steam')
  })

  it('returns null when value is missing', () => {
    const output = `
HKEY_CURRENT_USER\\Software\\Valve\\Steam
    SteamExe    REG_SZ    C:\\Steam\\steam.exe
`
    expect(parseRegValue(output, 'SteamPath')).toBeNull()
  })

  it('is case-insensitive for the value name', () => {
    const output = '    steampath    REG_SZ    D:\\Steam\r\n'
    expect(parseRegValue(output, 'SteamPath')).toBe('D:\\Steam')
  })
})

describe('steamRoot', () => {
  it('returns normalized steam path from registry', async () => {
    const root = await steamRoot(async (key, value) => {
      expect(key).toBe('HKCU\\Software\\Valve\\Steam')
      expect(value).toBe('SteamPath')
      return 'C:/Program Files (x86)/Steam'
    })
    expect(root).toBe('C:\\Program Files (x86)\\Steam')
  })

  it('returns null when registry has no value', async () => {
    expect(await steamRoot(async () => null)).toBeNull()
  })
})

describe('steamLibraries', () => {
  it('parses libraryfolders with three libraries incl. A:\\SteamLibrary', async () => {
    const root = 'C:\\Program Files (x86)\\Steam'
    const vdf = `
"libraryfolders"
{
  "0"
  {
    "path" "C:\\\\Program Files (x86)\\\\Steam"
  }
  "1"
  {
    "path" "A:\\\\SteamLibrary"
  }
  "2"
  {
    "path" "D:/Games/Steam"
  }
}`
    const fs = createFs({
      'C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf': vdf,
    })
    const libs = await steamLibraries(root, fs)
    expect(libs).toEqual([
      'C:\\Program Files (x86)\\Steam',
      'A:\\SteamLibrary',
      'D:\\Games\\Steam',
    ])
  })

  it('returns only root when libraryfolders.vdf is missing', async () => {
    const fs = createFs({})
    expect(await steamLibraries('C:\\Steam', fs)).toEqual(['C:\\Steam'])
  })

  it('parses old-format libraryfolders with numeric string values', async () => {
    const root = 'C:\\Steam'
    const vdf = `
"libraryfolders"
{
  "1" "D:\\\\SteamLibrary"
  "2" "E:\\\\Games"
}`
    const fs = createFs({ 'C:\\Steam\\steamapps\\libraryfolders.vdf': vdf })
    expect(await steamLibraries(root, fs)).toEqual(['C:\\Steam', 'D:\\SteamLibrary', 'E:\\Games'])
  })

  it('normalizes library paths: strips trailing separators, keeps drive root, dedupes case-insensitively', async () => {
    const root = 'C:\\Steam\\'
    const vdf = `
"libraryfolders"
{
  "0" { "path" "C:\\\\STEAM\\\\" }
  "1" { "path" "D:\\\\" }
  "2" { "path" "E:\\\\Games\\\\" }
  "3" { "path" "e:\\\\games" }
}`
    const fs = createFs({ 'C:\\Steam\\steamapps\\libraryfolders.vdf': vdf })
    expect(await steamLibraries(root, fs)).toEqual(['C:\\Steam', 'D:\\', 'E:\\Games'])
  })
})

describe('installedGames', () => {
  const baseFs = (manifest: string, name = 'appmanifest_10.acf') =>
    createFs(
      { [`C:\\Steam\\steamapps\\${name}`]: manifest },
      { 'C:\\Steam\\steamapps': [name] },
    )

  it('parses appmanifest fields', async () => {
    const fs = baseFs(`
"AppState"
{
  "appid" "10"
  "name" "Counter-Strike"
  "installdir" "Counter-Strike"
  "StateFlags" "4"
  "SizeOnDisk" "123456"
  "LastPlayed" "1700000000"
}`)
    const games = await installedGames(['C:\\Steam'], fs)
    expect(games).toEqual([
      {
        appId: '10',
        name: 'Counter-Strike',
        installDir: 'Counter-Strike',
        library: 'C:\\Steam',
        sizeOnDisk: 123456,
        lastPlayed: new Date(1700000000 * 1000).toISOString(),
      },
    ])
  })

  it('skips manifests without installed StateFlags bit (4)', async () => {
    const fs = baseFs(`
"AppState"
{
  "appid" "20"
  "name" "Not Installed"
  "installdir" "NotInstalled"
  "StateFlags" "2"
}`)
    expect(await installedGames(['C:\\Steam'], fs)).toEqual([])
  })

  it('skips tool/runtime names', async () => {
    const manifests: Record<string, string> = {
      'C:\\Steam\\steamapps\\appmanifest_1.acf': `"AppState" { "appid" "1" "name" "Steamworks Common Redistributables" "installdir" "redist" "StateFlags" "4" }`,
      'C:\\Steam\\steamapps\\appmanifest_2.acf': `"AppState" { "appid" "2" "name" "Proton 8.0" "installdir" "proton" "StateFlags" "4" }`,
      'C:\\Steam\\steamapps\\appmanifest_3.acf': `"AppState" { "appid" "3" "name" "Steam Linux Runtime 3.0" "installdir" "slr" "StateFlags" "4" }`,
      'C:\\Steam\\steamapps\\appmanifest_4.acf': `"AppState" { "appid" "4" "name" "SteamVR" "installdir" "steamvr" "StateFlags" "4" }`,
      'C:\\Steam\\steamapps\\appmanifest_5.acf': `"AppState" { "appid" "5" "name" "Real Game" "installdir" "real" "StateFlags" "4" }`,
    }
    const fs = createFs(manifests, {
      'C:\\Steam\\steamapps': Object.keys(manifests).map((p) => p.split('\\').pop() as string),
    })
    const games = await installedGames(['C:\\Steam'], fs)
    expect(games.map((g) => g.name)).toEqual(['Real Game'])
  })

  it('matches skip list by whole name (exact or prefix+space), keeping "Proton Pinball"', async () => {
    const manifests: Record<string, string> = {
      'C:\\Steam\\steamapps\\appmanifest_1.acf': `"AppState" { "appid" "1" "name" "Proton 9.0" "installdir" "p9" "StateFlags" "4" }`,
      'C:\\Steam\\steamapps\\appmanifest_2.acf': `"AppState" { "appid" "2" "name" "Proton Pinball" "installdir" "pp" "StateFlags" "4" }`,
    }
    const fs = createFs(manifests, {
      'C:\\Steam\\steamapps': ['appmanifest_1.acf', 'appmanifest_2.acf'],
    })
    const games = await installedGames(['C:\\Steam'], fs)
    expect(games.map((g) => g.name)).toEqual(['Proton Pinball'])
  })

  it('ignores malformed manifests and keeps going', async () => {
    const fs = createFs(
      {
        'C:\\Steam\\steamapps\\appmanifest_1.acf': 'not valid vdf {{{',
        'C:\\Steam\\steamapps\\appmanifest_2.acf': `"AppState" { "appid" "2" "name" "Ok" "installdir" "ok" "StateFlags" "4" }`,
      },
      { 'C:\\Steam\\steamapps': ['appmanifest_1.acf', 'appmanifest_2.acf'] },
    )
    const games = await installedGames(['C:\\Steam'], fs)
    expect(games).toHaveLength(1)
    expect(games[0]?.appId).toBe('2')
  })
})

describe('coverArt', () => {
  it('returns first existing cover candidate', async () => {
    const fs = createFs({
      'C:\\Steam\\appcache\\librarycache\\10_library_600x900.jpg': 'img',
    })
    expect(await coverArt('C:\\Steam', '10', fs)).toBe(
      'C:\\Steam\\appcache\\librarycache\\10_library_600x900.jpg',
    )
  })

  it('falls back through candidates in order and picks the first when all exist', async () => {
    const fs = createFs({
      'C:\\Steam\\appcache\\librarycache\\10\\library_600x900.jpg': 'img1',
      'C:\\Steam\\appcache\\librarycache\\10_library_600x900.jpg': 'img2',
      'C:\\Steam\\appcache\\librarycache\\10\\header.jpg': 'img3',
      'C:\\Steam\\appcache\\librarycache\\10_header.jpg': 'img4',
    })
    expect(await coverArt('C:\\Steam', '10', fs)).toBe(
      'C:\\Steam\\appcache\\librarycache\\10\\library_600x900.jpg',
    )
  })

  it('returns null when no cover exists', async () => {
    expect(await coverArt('C:\\Steam', '10', createFs({}))).toBeNull()
  })
})

describe('launchUrl', () => {
  it('builds steam launch URL', () => {
    expect(launchUrl('440')).toBe('steam://rungameid/440')
  })
})

describe('validateManualGame', () => {
  it('accepts a valid manual game', () => {
    expect(
      validateManualGame({ id: 'g1', name: 'My Game', exePath: 'C:\\Games\\game.exe', cover: 'C:\\c.jpg' }),
    ).toEqual({ id: 'g1', name: 'My Game', exePath: 'C:\\Games\\game.exe', cover: 'C:\\c.jpg' })
  })

  it('rejects non-absolute exePath', () => {
    expect(() => validateManualGame({ id: 'g1', name: 'X', exePath: 'game.exe' })).toThrow(/absolute/)
  })

  it('rejects exePath not ending with .exe', () => {
    expect(() => validateManualGame({ id: 'g1', name: 'X', exePath: 'C:\\game.bat' })).toThrow(/\.exe/)
  })

  it('rejects missing required fields', () => {
    expect(() => validateManualGame({ name: 'X', exePath: 'C:\\g.exe' })).toThrow(/id/)
  })
})

describe('listGames', () => {
  it('combines steam and manual games, sorted case-insensitive by name', async () => {
    const fs = createFs(
      {
        'C:\\Steam\\steamapps\\libraryfolders.vdf': `"libraryfolders" { "0" { "path" "C:\\\\Steam" } }`,
        'C:\\Steam\\steamapps\\appmanifest_10.acf': `"AppState" { "appid" "10" "name" "zeta" "installdir" "z" "StateFlags" "4" }`,
        'C:\\Steam\\steamapps\\appmanifest_20.acf': `"AppState" { "appid" "20" "name" "Alpha" "installdir" "a" "StateFlags" "4" }`,
      },
      { 'C:\\Steam\\steamapps': ['libraryfolders.vdf', 'appmanifest_10.acf', 'appmanifest_20.acf'] },
    )
    const { games, problems } = await listGames({
      fs,
      readRegistry: async () => 'C:\\Steam',
      manualGames: [{ id: 'm1', name: 'beta', exePath: 'D:\\beta.exe' }],
    })
    expect(problems).toEqual([])
    expect(games.map((g) => g.name)).toEqual(['Alpha', 'beta', 'zeta'])
    expect(games.find((g) => g.name === 'beta')).toMatchObject({ source: 'manual', launch: 'D:\\beta.exe' })
    expect(games.find((g) => g.name === 'Alpha')).toMatchObject({ source: 'steam', launch: 'steam://rungameid/20' })
  })

  it('returns empty list and does not throw when Steam is missing', async () => {
    const result = await listGames({
      fs: createFs({}),
      readRegistry: async () => null,
    })
    expect(result).toEqual({ games: [], problems: [] })
  })

  it('does not throw when registry read fails', async () => {
    const { games, problems } = await listGames({
      fs: createFs({}),
      readRegistry: async () => {
        throw new Error('boom')
      },
      manualGames: [{ id: 'm1', name: 'Solo', exePath: 'C:\\solo.exe' }],
    })
    expect(problems).toEqual([])
    expect(games.map((g) => g.name)).toEqual(['Solo'])
  })

  it('uses Steam root for cover art, not the game library', async () => {
    const fs = createFs(
      {
        'C:\\Steam\\steamapps\\libraryfolders.vdf': `"libraryfolders" { "0" { "path" "C:\\\\Steam" } "1" { "path" "D:\\\\Games" } }`,
        'D:\\Games\\steamapps\\appmanifest_10.acf': `"AppState" { "appid" "10" "name" "Game" "installdir" "g" "StateFlags" "4" }`,
        'C:\\Steam\\appcache\\librarycache\\10\\library_600x900.jpg': 'img',
      },
      {
        'C:\\Steam\\steamapps': ['libraryfolders.vdf'],
        'D:\\Games\\steamapps': ['appmanifest_10.acf'],
      },
    )
    const { games } = await listGames({ fs, readRegistry: async () => 'C:\\Steam' })
    expect(games).toHaveLength(1)
    expect(games[0]?.cover).toBe('C:\\Steam\\appcache\\librarycache\\10\\library_600x900.jpg')
  })

  it('skips invalid manual games and reports problems', async () => {
    const { games, problems } = await listGames({
      fs: createFs({}),
      readRegistry: async () => null,
      manualGames: [
        { id: 'ok', name: 'Good', exePath: 'C:\\good.exe' },
        { id: '', name: 'Bad', exePath: 'C:\\bad.exe' },
        { id: 'ok2', name: 'Also Good', exePath: 'D:\\also.exe' },
      ],
    })
    expect(games.map((g) => g.name)).toEqual(['Also Good', 'Good'])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/manualGames\[1\]/)
  })
})
