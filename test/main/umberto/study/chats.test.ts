import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  appendTurn,
  historyForPrompt,
  needsSummary,
  readChat,
  writeChat,
  type ChatLog,
  type ChatTurn,
} from '../../../../src/main/umberto/study/chats'
import { chatPathFor } from '../../../../src/main/umberto/study/paths'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'chats-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const EMPTY: ChatLog = { summary: '', summarisedUntil: 0, turns: [] }

function turn(i: number): ChatTurn {
  return { at: `2026-12-10T10:${String(i).padStart(2, '0')}:00Z`, role: i % 2 === 0 ? 'user' : 'assistant', text: `turn ${i}` }
}

function logWith(n: number, summarisedUntil = 0, summary = ''): ChatLog {
  let log: ChatLog = { ...EMPTY, summary, summarisedUntil }
  for (let i = 0; i < n; i++) log = appendTurn(log, turn(i))
  return log
}

describe('appendTurn', () => {
  it('returns a new log with the turn appended and does not mutate the input', () => {
    const before = logWith(2)
    const after = appendTurn(before, turn(2))
    expect(after.turns).toHaveLength(3)
    expect(after.turns[2]).toEqual(turn(2))
    expect(before.turns).toHaveLength(2)
    expect(after.summary).toBe(before.summary)
    expect(after.summarisedUntil).toBe(before.summarisedUntil)
  })
})

describe('historyForPrompt', () => {
  it('returns the summary and only the last 10 of 12 turns', () => {
    const log = logWith(12, 0, 'earlier talk')
    const { summary, recent } = historyForPrompt(log)
    expect(summary).toBe('earlier talk')
    expect(recent).toHaveLength(10)
    expect(recent).toEqual(log.turns.slice(2))
    expect(recent[0]).toEqual(turn(2))
    expect(recent[9]).toEqual(turn(11))
  })

  it('returns all turns when there are fewer than 10', () => {
    const log = logWith(3)
    expect(historyForPrompt(log).recent).toEqual(log.turns)
  })
})

describe('needsSummary', () => {
  it('is false with 10 unsummarised turns', () => {
    expect(needsSummary(logWith(10))).toBe(false)
  })

  it('is true with 11 unsummarised turns', () => {
    expect(needsSummary(logWith(11))).toBe(true)
  })

  it('counts only turns after summarisedUntil', () => {
    expect(needsSummary(logWith(15, 5))).toBe(false)
    expect(needsSummary(logWith(16, 5))).toBe(true)
  })
})

describe('readChat / writeChat', () => {
  const path = chatPathFor('WS2026/Analysis 2', 'reader')

  it('returns an empty log when the file is missing', async () => {
    expect(await readChat(root, path)).toEqual(EMPTY)
  })

  it('round-trips a log through writeChat and readChat, creating folders', async () => {
    const log = appendTurn(
      { ...EMPTY, summary: 'sum', summarisedUntil: 1 },
      { at: '2026-12-10T10:00:00Z', role: 'user', text: 'hi', page: 3, file: 'VO 05.pdf', depth: 'deep', provider: 'claude' },
    )
    await writeChat(root, path, log)
    expect(await readChat(root, path)).toEqual(log)
  })

  it('returns an empty log for corrupt JSON and leaves the file untouched', async () => {
    const abs = join(root, 'uni', ...path.split('/'))
    await mkdir(join(abs, '..'), { recursive: true })
    const corrupt = '{ not json'
    await writeFile(abs, corrupt, 'utf8')
    expect(await readChat(root, path)).toEqual(EMPTY)
    expect(await readFile(abs, 'utf8')).toBe(corrupt)
  })

  it('returns an empty log for JSON that fails validation', async () => {
    const abs = join(root, 'uni', ...path.split('/'))
    await mkdir(join(abs, '..'), { recursive: true })
    await writeFile(abs, JSON.stringify({ summary: 1, turns: 'nope' }), 'utf8')
    expect(await readChat(root, path)).toEqual(EMPTY)
  })

  it('rejects a path that leaves uni/', async () => {
    await expect(readChat(root, '../secret.json')).rejects.toThrow()
    await expect(writeChat(root, '../secret.json', EMPTY)).rejects.toThrow()
  })
})
