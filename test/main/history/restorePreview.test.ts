import { vi } from 'vitest'
vi.setConfig({ testTimeout: 30_000 })
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHistoryService, type GitHistoryService } from '../../../src/main/history/GitHistoryService'

let base: string
let root: string
let clock: Date
let service: GitHistoryService

const git = (...args: string[]): string => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
const w = async (rel: string, text: string): Promise<void> => {
  await fs.mkdir(join(root, rel, '..'), { recursive: true })
  await fs.writeFile(join(root, rel), text)
}
const tick = (minutes: number): void => {
  clock = new Date(clock.getTime() + minutes * 60_000)
}

beforeEach(async () => {
  base = await fs.mkdtemp(join(tmpdir(), 'aos-preview-'))
  root = join(base, 'data')
  await fs.mkdir(root)
  clock = new Date('2026-11-20T10:00:00+01:00')
  service = await createHistoryService({ root, device: 'pc-a', backupTargets: [join(base, 'backups')], now: () => clock })
})

afterEach(async () => {
  await service.close()
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5 })
})

describe('restorePreview', () => {
  it('lists files that come back, go to trash and change, and writes nothing', async () => {
    await w('goals/keep.md', 'one\n')
    await w('goals/gone.md', 'will be deleted\n')
    await service.commitPending('t1')
    tick(60)
    const target = clock.toISOString()
    tick(60)
    await fs.rm(join(root, 'goals/gone.md'))
    await w('goals/keep.md', 'two\n')
    await w('goals/new.md', 'new\n')
    await service.commitPending('t2')
    await w('goals/untracked.md', 'pending\n') // not committed yet

    const headBefore = git('rev-parse', 'HEAD')
    const statusBefore = git('status', '--porcelain')
    const preview = await service.restorePreview('.', target)

    expect(preview.comeBack).toEqual(['goals/gone.md'])
    expect(preview.change).toEqual(['goals/keep.md'])
    expect(preview.toTrash).toEqual(['goals/new.md', 'goals/untracked.md'])
    expect(git('rev-parse', 'HEAD')).toBe(headBefore)
    expect(git('status', '--porcelain')).toBe(statusBefore)
    expect(await fs.readFile(join(root, 'goals/keep.md'), 'utf8')).toBe('two\n')
    await expect(fs.stat(join(root, 'goals/gone.md'))).rejects.toThrow()
    await expect(fs.stat(join(root, '_trash'))).rejects.toThrow()
  })

  it('respects the folder scope', async () => {
    await w('a/x.md', '1\n')
    await w('b/y.md', '1\n')
    await service.commitPending('t1')
    tick(60)
    const target = clock.toISOString()
    tick(60)
    await w('a/x.md', '2\n')
    await w('b/y.md', '2\n')
    await service.commitPending('t2')
    const preview = await service.restorePreview('a', target)
    expect(preview.change).toEqual(['a/x.md'])
  })

  it('matches what restoreAt then does', async () => {
    await w('a.md', 'old\n')
    await service.commitPending('t1')
    tick(60)
    const target = clock.toISOString()
    tick(60)
    await w('a.md', 'new\n')
    await w('b.md', 'extra\n')
    await service.commitPending('t2')
    const preview = await service.restorePreview('.', target)
    await service.restoreAt('.', target)
    expect(await fs.readFile(join(root, 'a.md'), 'utf8')).toBe('old\n')
    expect(preview.change).toEqual(['a.md'])
    expect(preview.toTrash).toEqual(['b.md'])
    await expect(fs.stat(join(root, '_trash/b.md'))).resolves.toBeTruthy()
  })

  it('rejects a time before any version and a bad time', async () => {
    await expect(service.restorePreview('.', '2000-01-01T00:00:00Z')).rejects.toThrow(/No version/)
    await expect(service.restorePreview('.', 'nonsense')).rejects.toThrow(/Invalid time/)
    await expect(service.restorePreview('../x', clock.toISOString())).rejects.toThrow(/Invalid path/)
  })

  it('records the device on file history entries', async () => {
    await w('a.md', 'x\n')
    await service.commitPending('t1')
    const entries = await service.fileHistory('a.md')
    expect(entries[0]?.device).toBe('pc-a')
  })
})
