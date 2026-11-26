/**
 * Owner: B8b. Command bar eval: runs the fast parser and the local model (Ollama) over the eval set.
 * Run with `npm run eval:command`. Not part of `npm run check`. Synthetic data only; talks to 127.0.0.1 only.
 * Env: AOS_LOCAL_MODEL (default qwen3:8b), AOS_OLLAMA_URL (default http://127.0.0.1:11434).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fastParse } from '../src/shared/command/fast'
import { entryMatches, type EvalEntry, type EvalSet } from '../src/shared/command/evalMatch'
import { commandPrompt, parseModelOutput } from '../src/main/ai/prompts/command'

const OLLAMA = process.env.AOS_OLLAMA_URL ?? 'http://127.0.0.1:11434'
const MODEL = process.env.AOS_LOCAL_MODEL ?? 'qwen3:8b'
const TIMEOUT_MS = 120_000

const set = JSON.parse(readFileSync(resolve('test/shared/command/eval-set.json'), 'utf8')) as EvalSet

interface Tally {
  total: number
  correct: number
}
const byAction = new Map<string, { fast: Tally; model: Tally }>()

function tally(action: string, which: 'fast' | 'model', correct: boolean): void {
  const row = byAction.get(action) ?? { fast: { total: 0, correct: 0 }, model: { total: 0, correct: 0 } }
  row[which].total++
  if (correct) row[which].correct++
  byAction.set(action, row)
}

async function ollamaUp(): Promise<boolean> {
  try {
    const response = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(3000) })
    return response.ok
  } catch {
    return false
  }
}

async function askModel(entry: EvalEntry): Promise<string> {
  const response = await fetch(`${OLLAMA}/api/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      prompt: commandPrompt(entry.text, set.now),
      stream: false,
      options: { temperature: 0 },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Ollama answered ${response.status}`)
  const body = (await response.json()) as { response?: string }
  return body.response ?? ''
}

function percent(t: Tally): string {
  return t.total === 0 ? '   -' : `${String(Math.round((100 * t.correct) / t.total)).padStart(3)}%`
}

async function main(): Promise<void> {
  let fastClaimed = 0
  for (const entry of set.entries) {
    const fast = fastParse(entry.text, set.now)
    if (fast === null) continue
    fastClaimed++
    tally(String(entry.expected.action), 'fast', entryMatches(entry, fast))
  }
  console.log(`Eval set: ${set.entries.length} commands; fast parser handles ${fastClaimed}.`)

  if (!(await ollamaUp())) {
    console.log(`Ollama is not running at ${OLLAMA}: skipping the model part (start Ollama and pull ${MODEL}).`)
  } else {
    console.log(`Model: ${MODEL} (${OLLAMA}). Running ${set.entries.length} commands, this takes a while...`)
    for (const entry of set.entries) {
      let correct = false
      try {
        // The fast parser answers first in the app; the model only sees what it declines. Score the model on all
        // entries so its quality is visible independent of the parser.
        correct = entryMatches(entry, parseModelOutput(await askModel(entry), set.now))
      } catch (error) {
        console.log(`  model error on "${entry.text}": ${error instanceof Error ? error.message : String(error)}`)
      }
      tally(String(entry.expected.action), 'model', correct)
      if (!correct) console.log(`  miss: ${entry.text}${entry.ambiguous ? '  (ambiguous)' : ''}`)
    }
  }

  console.log('\naction             fast parser (claimed)   model (all entries)')
  for (const [action, row] of [...byAction].sort(([a], [b]) => a.localeCompare(b))) {
    const fast = row.fast.total === 0 ? '-' : `${row.fast.correct}/${row.fast.total} ${percent(row.fast)}`
    const model = row.model.total === 0 ? '-' : `${row.model.correct}/${row.model.total} ${percent(row.model)}`
    console.log(`${action.padEnd(18)} ${fast.padEnd(23)} ${model}`)
  }
}

void main()
