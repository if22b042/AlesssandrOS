/**
 * Owner: P8 (FR-AND capture). A line typed on the phone goes through the same interpretation and executor as the PC
 * command bar. Actions that need the PC itself (open a screen, search, start a game or an app, project to-dos) are
 * refused with a calm message; the rest run, with the second "Enter" of the bar replaced by `confirm: true`.
 */
import type { CommandAction } from '../../shared/command'
import type { AiLayer } from '../ai/AiLayer'
import { CommandExecutor } from '../command/execute'
import { interpret } from '../command/interpret'
import type { DataStore } from '../data/DataStore'

export interface CaptureResult {
  ok: boolean
  message: string
  /** Plain-words reading of the line, set when the phone has to confirm it first. */
  summary?: string
  needsConfirmation?: boolean
  commandId?: string | null
}

export interface PhoneCapture {
  capture(line: string, confirm: boolean): Promise<CaptureResult>
  thought(text: string): Promise<CaptureResult>
}

export interface PhoneCaptureDeps {
  store: DataStore
  dataRoot: string
  device: string
  ai: Pick<AiLayer, 'run'>
  now?: () => Date
}

const PHONE_ACTIONS = new Set<CommandAction['action']>([
  'create-block',
  'create-milestone',
  'create-recurring',
  'add-thought',
  'add-to-umberto',
  'log-workout',
])

const needsPc = (): never => {
  throw new Error('This needs the PC')
}

export function createPhoneCapture(deps: PhoneCaptureDeps): PhoneCapture {
  const now = deps.now ?? ((): Date => new Date())
  const executor = new CommandExecutor({
    store: deps.store,
    dataRoot: deps.dataRoot,
    device: deps.device,
    now,
    projects: { list: async () => [], addTodo: async () => needsPc() },
    games: { list: async () => [], launch: async () => needsPc() },
    openApp: async () => needsPc(),
    openRoute: () => undefined,
  })

  async function run(action: CommandAction, raw: string): Promise<CaptureResult> {
    const result = await executor.execute({ action, raw })
    return { ok: result.ok, message: result.message, commandId: result.commandId }
  }

  return {
    async capture(line, confirm) {
      const reading = await interpret(line, { ai: deps.ai, now })
      const first = reading.items[0]
      if (!first || first.action.action === 'unknown') return { ok: false, message: 'I did not understand that' }
      if (!PHONE_ACTIONS.has(first.action.action)) return { ok: false, message: 'That one needs the PC. Nothing was done.' }
      if (first.confirm && !confirm) return { ok: false, needsConfirmation: true, summary: first.summary, message: 'Confirm to save' }
      return run(first.action, line)
    },
    thought(text) {
      return run({ action: 'add-thought', text, confidence: 1, needsConfirmation: false }, text)
    },
  }
}
