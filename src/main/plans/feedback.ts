import type { AiInputPart } from '../ai/AiLayer'
import type { PlansEnv } from './env'

/** The user's schedule feedback as one private-tagged part; the gate reduces it to a neutral summary for Claude (BR-02). */
export async function feedbackParts(env: PlansEnv): Promise<AiInputPart[]> {
  const texts = (await env.store.list('feedback'))
    .map((f) => f.frontmatter)
    .filter((f) => f.target === 'schedule')
    .slice(-8)
    .map((f) => f.text)
  return texts.length === 0 ? [] : [{ source: 'feedback', text: `Schedule feedback:\n${texts.map((t) => `- ${t}`).join('\n')}` }]
}
