import type { RitualsEnv } from './env'

/** Extra suggesters run by the morning suggest step (e.g. plan re-plans, P7). Each returns how many cards it created. */
export type SuggestHook = (env: RitualsEnv, date: string) => Promise<number>

const hooks = new Set<SuggestHook>()

/** Returns the function that removes the hook again. */
export function registerSuggestHook(hook: SuggestHook): () => void {
  hooks.add(hook)
  return () => void hooks.delete(hook)
}

/** A failing hook never breaks the suggest step. */
export async function runSuggestHooks(env: RitualsEnv, date: string): Promise<number> {
  let created = 0
  for (const hook of hooks) {
    try {
      created += await hook(env, date)
    } catch {
      // the other suggestions are unaffected
    }
  }
  return created
}
