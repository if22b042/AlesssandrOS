import { handle } from '../ipc'
import type { AiLayer } from './AiLayer'
import { createAiHandlers } from './validate'

/** Registers `ai:run` and `ai:status`. Every `ai:run` payload is validated before it reaches the layer. */
export function registerAi(layer: AiLayer): void {
  const h = createAiHandlers(layer)
  handle('ai:run', (payload) => h.run(payload))
  handle('ai:status', () => h.status())
}
