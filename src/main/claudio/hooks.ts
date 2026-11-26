import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { atomicWrite, backupFile, serialized } from './decisions'
import { readText } from './setup'
import type { Decision } from './types'

/**
 * FR-CLA-11 (BR-06 exception b): turn a deterministic decision into a real hook. `proposeHook` never writes;
 * `applyHook` writes `settings.json` only with the token that `proposeHook` produced for exactly that patch.
 * `settings.local.json` is never written.
 */

export interface HookPatch {
  /** Target `settings.json`. */
  file: string
  /** Fragment merged into the file: `{ hooks: { <Event>: [ <entry> ] } }`. */
  json: { hooks: Record<string, unknown[]> }
  decisionId: string
}

export type HookProposal =
  | { ok: true; patch: HookPatch; token: string; preview: string }
  | { ok: false; reason: string }

const secret = randomBytes(32)

function canonical(patch: HookPatch): string {
  return JSON.stringify([patch.file, patch.decisionId, patch.json])
}

function sign(patch: HookPatch): string {
  return createHmac('sha256', secret).update(canonical(patch)).digest('hex')
}

const CMD_RE = /\b(?:git|npm|pnpm|yarn|docker|gh|rm|curl|pip)\s+[\w-]+(?:\s+-[\w-]+)*/i

/** The command a "before ..." condition refers to, or undefined when the condition is not deterministic. */
export function commandOf(when: string): string | undefined {
  const m = /\bbefore\b([^]*)$/i.exec(when)
  if (!m) return undefined
  const rest = m[1] as string
  const quoted = /[`"']([^`"']{2,80})[`"']/.exec(rest)
  if (quoted) return (quoted[1] as string).trim()
  const bare = CMD_RE.exec(rest)
  return bare ? bare[0].trim() : undefined
}

function hookCommand(pattern: string, reason: string): string {
  const payload = Buffer.from(JSON.stringify({ p: pattern, r: reason }), 'utf8').toString('base64')
  const script =
    "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{" +
    `const o=JSON.parse(Buffer.from('${payload}','base64').toString());` +
    'const c=String((JSON.parse(d).tool_input||{}).command||\'\');' +
    "if(new RegExp(o.p).test(c))console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse'," +
    "permissionDecision:'ask',permissionDecisionReason:o.r}}))}catch(e){}})"
  return `node -e "${script}"`
}

/** Pure. Builds the exact settings.json change for a decision, without writing anything. */
export function proposeHook(decision: Decision, opts: { claudeHome: string }): HookProposal {
  const cmd = commandOf(decision.when)
  if (!cmd) return { ok: false, reason: 'This condition is not a fixed command, so it cannot become a hook.' }
  const pattern = '\\b' + cmd.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+') + '(?![\\w-])'
  const reason = `AlessandrOS decision: ${decision.action}`
  const file =
    decision.scope === 'global' ? join(opts.claudeHome, 'settings.json') : join(decision.scope, '.claude', 'settings.json')
  const patch: HookPatch = {
    file,
    decisionId: decision.id,
    json: {
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: hookCommand(pattern, reason) }] }],
      },
    },
  }
  return { ok: true, patch, token: sign(patch), preview: JSON.stringify(patch.json, null, 2) }
}

export interface HookStore {
  backupDir: string
  now?: () => Date
}

export async function applyHook(
  patch: HookPatch,
  confirmToken: string,
  store: HookStore,
): Promise<{ written: boolean; file: string }> {
  if (basename(patch.file).toLowerCase() !== 'settings.json') {
    throw new Error('Hooks are only ever written to settings.json')
  }
  const expected = Buffer.from(sign(patch))
  const given = Buffer.from(typeof confirmToken === 'string' ? confirmToken : '')
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    throw new Error('Confirmation token does not match this patch')
  }
  const file = patch.file
  return serialized(file, async () => {
    const text = (await readText(file)) ?? undefined
    let settings: Record<string, unknown> = {}
    if (text !== undefined && text.trim() !== '') {
      const v: unknown = JSON.parse(text)
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('settings.json is not a JSON object')
      settings = v as Record<string, unknown>
    }
    const hooksRaw = settings.hooks
    if (hooksRaw !== undefined && (typeof hooksRaw !== 'object' || hooksRaw === null || Array.isArray(hooksRaw))) {
      throw new Error('settings.json "hooks" is not an object')
    }
    const hooks = (hooksRaw ?? {}) as Record<string, unknown>
    let changed = false
    for (const [event, entries] of Object.entries(patch.json.hooks)) {
      const cur = hooks[event]
      if (cur !== undefined && !Array.isArray(cur)) throw new Error(`settings.json hooks.${event} is not a list`)
      const list: unknown[] = Array.isArray(cur) ? cur : []
      for (const e of entries) {
        if (!list.some((x) => JSON.stringify(x) === JSON.stringify(e))) {
          list.push(e)
          changed = true
        }
      }
      hooks[event] = list
    }
    if (!changed) return { written: false, file }
    settings.hooks = hooks
    const src = text ?? ''
    const eol = src.includes('\r\n') ? '\r\n' : '\n'
    const indent = /^([ \t]+)"/m.exec(src)?.[1] ?? '  '
    let out = JSON.stringify(settings, null, indent)
    if (eol === '\r\n') out = out.replace(/\n/g, '\r\n')
    if (src === '' || /\n$/.test(src)) out += eol
    if (text !== undefined) {
      await backupFile(file, store.backupDir, `hook-${basename(dirname(file)) || 'settings'}`, (store.now ?? (() => new Date()))())
    } else {
      await mkdir(dirname(file), { recursive: true })
    }
    await atomicWrite(file, out)
    return { written: true, file }
  })
}
