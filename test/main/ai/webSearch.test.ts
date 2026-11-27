import { describe, expect, it } from 'vitest'
import { createAiLayer } from '../../../src/main/ai/layer'
import { AI_TASKS, ROUTING } from '../../../src/main/ai/routing'
import { makeFakes, tmpLog } from './helpers'

async function layerWith(f = makeFakes()) {
  const layer = createAiLayer({ settings: { localModel: 'qwen3:8b' }, logPath: await tmpLog(), fetch: f.fetch, execFile: f.execFile, claudePath: 'claude-test' })
  return { f, layer }
}

const disallowed = (args: readonly string[]): string[] => (args[args.indexOf('--disallowedTools') + 1] ?? '').split(',')

describe('web search option of the Claude provider', () => {
  it('video-recommendations allows WebSearch and nothing else', async () => {
    const { f, layer } = await layerWith()
    const res = await layer.run({ task: 'video-recommendations', input: [{ source: 'instruction', text: 'find videos' }] })
    expect(res.ok).toBe(true)
    const args = f.claudeCalls[0]!.args
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('WebSearch')
    const blocked = disallowed(args)
    expect(blocked).not.toContain('WebSearch')
    for (const tool of ['Bash', 'Edit', 'Write', 'Read', 'Glob', 'Grep', 'WebFetch', 'NotebookEdit', 'Task', 'Agent']) expect(blocked).toContain(tool)
  })

  it('every other Claude task keeps all tools disallowed and never gets --allowedTools', async () => {
    const claudeTasks = AI_TASKS.filter((t) => ROUTING[t] === 'claude' && t !== 'video-recommendations')
    expect(claudeTasks.length).toBeGreaterThan(3)
    for (const task of claudeTasks) {
      const { f, layer } = await layerWith()
      await layer.run({ task, input: [{ source: 'instruction', text: 'x' }] })
      const args = f.claudeCalls[0]!.args
      expect(args, task).not.toContain('--allowedTools')
      expect(disallowed(args), task).toContain('WebSearch')
    }
  })

  it('web search still sends the prompt on stdin, in the empty working directory', async () => {
    const { f, layer } = await layerWith()
    await layer.run({ task: 'video-recommendations', input: [{ source: 'instruction', text: 'UNIQUE-SEARCH-PROMPT' }] })
    const call = f.claudeCalls[0]!
    expect(call.args.join(' ')).not.toContain('UNIQUE-SEARCH-PROMPT')
    expect(call.stdin).toContain('UNIQUE-SEARCH-PROMPT')
  })
})
