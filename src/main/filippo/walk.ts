import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { FILIPPO_MAX_NOTE_BYTES, isMarkdownPath, noteName, type FilippoNote } from '../../shared/filippo'
import { isIgnoredName, isTempName } from './paths'

export const MAX_NOTES = 5000
const MAX_DEPTH = 12

/** Every Markdown file under `base` (ignored and dot folders skipped, links not followed), sorted by path. */
export async function walkNotes(base: string): Promise<{ notes: FilippoNote[]; truncated: boolean }> {
  const notes: FilippoNote[] = []
  let truncated = false
  async function visit(dir: string, rel: string, depth: number): Promise<void> {
    if (depth > MAX_DEPTH || truncated) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const e of entries) {
      if (truncated) return
      const path = rel === '' ? e.name : `${rel}/${e.name}`
      if (e.isDirectory()) {
        if (isIgnoredName(e.name) || e.name.startsWith('.')) continue
        await visit(join(dir, e.name), path, depth + 1)
      } else if (e.isFile() && isMarkdownPath(e.name) && !isTempName(e.name)) {
        if (notes.length >= MAX_NOTES) truncated = true
        else notes.push({ path, name: noteName(path) })
      }
    }
  }
  await visit(base, '', 0)
  return { notes, truncated }
}

/** Texts of the given notes (files over 1 MB or unreadable count as empty). */
export async function readTexts(base: string, notes: readonly FilippoNote[]): Promise<Map<string, string>> {
  const texts = new Map<string, string>()
  let next = 0
  async function worker(): Promise<void> {
    for (let i = next++; i < notes.length; i = next++) {
      const note = notes[i]
      if (!note) continue
      try {
        const buf = await readFile(join(base, ...note.path.split('/')))
        texts.set(note.path, buf.length > FILIPPO_MAX_NOTE_BYTES ? '' : buf.toString('utf8'))
      } catch {
        texts.set(note.path, '')
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  return texts
}
