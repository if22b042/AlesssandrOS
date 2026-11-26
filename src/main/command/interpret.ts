/** Owner: U4. Typed line -> interpretation: the fast parser first, the local model only when it declines. */
import { fastParse, type CommandAction } from '../../shared/command'
import type { AiLayer } from '../ai/AiLayer'
import { commandPrompt, parseModelOutput } from '../ai/prompts/command'
import { describeAction } from './describe'
import type { Interpretation, InterpretResponse } from './contract'

export interface InterpretDeps {
  ai: Pick<AiLayer, 'run'>
  now: () => Date
}

function item(action: CommandAction, now: Date): Interpretation {
  return { action, summary: describeAction(action, now), confirm: action.needsConfirmation }
}

/** What Tab can switch to when the model's reading is not what the user meant. */
function alternatives(text: string, primary: CommandAction): CommandAction[] {
  const out: CommandAction[] = []
  if (primary.action !== 'add-thought') out.push({ action: 'add-thought', text, confidence: 1, needsConfirmation: true })
  if (primary.action !== 'search') out.push({ action: 'search', query: text, confidence: 1, needsConfirmation: false })
  return out
}

export async function interpret(text: string, deps: InterpretDeps): Promise<InterpretResponse> {
  const clean = text.trim()
  const now = deps.now()
  const fast = fastParse(clean, now)
  if (fast !== null) return { source: 'fast', items: [item(fast, now)], offline: false }

  let offline = false
  let primary: CommandAction = { action: 'unknown', confidence: 0, needsConfirmation: true }
  try {
    // Command text may hold private thoughts: tagged `command`, and the task routes to the local model only.
    const result = await deps.ai.run({ task: 'command-parse', input: [{ source: 'command', text: commandPrompt(clean, now) }] })
    if (result.ok && result.output !== undefined) primary = parseModelOutput(result.output, now)
    else offline = true
  } catch {
    offline = true
  }
  const items = [primary, ...alternatives(clean, primary)].map((a) => item(a, now))
  return { source: 'model', items, offline }
}
