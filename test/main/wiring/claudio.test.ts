import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DECISIONS_END, DECISIONS_START } from '../../../src/main/claudio'
import { registerClaudio } from '../../../src/main/wiring/claudio'
import { harness, tmpEnv, type Harness, type Tmp } from './helpers'

let env: Tmp
let h: Harness
let claudeHome: string
let projectsRoot: string
let project: string
let userData: string
const run = vi.fn()
const execFile = vi.fn(async () => ({ stdout: '', stderr: '' }))

beforeEach(async () => {
  env = await tmpEnv()
  h = harness()
  claudeHome = join(env.dir, 'claude-home')
  projectsRoot = join(env.dir, 'claude-projects')
  project = join(env.dir, 'proj')
  userData = join(env.dir, 'user')
  await mkdir(claudeHome, { recursive: true })
  await mkdir(join(project, '.claude'), { recursive: true })
  await mkdir(projectsRoot, { recursive: true })
  await writeFile(join(claudeHome, 'CLAUDE.md'), '# Global\n- Always be calm\n')
  await writeFile(join(project, 'CLAUDE.md'), '# Project\n\nIntro text outside the managed section.\n')
  run.mockReset()
  execFile.mockClear()
  registerClaudio({
    handle: h.handle,
    dataRoot: join(env.dir, 'data'),
    userDataDir: userData,
    claudeProjectsRoot: projectsRoot,
    claudeHome,
    ai: { run } as never,
    execFile: execFile as never,
    now: () => new Date('2026-11-26T10:00:00Z'),
  })
})
afterEach(() => env.cleanup())

describe('claudio channels', () => {
  it('registers exactly the claudio channels', () => {
    expect(h.channels().sort()).toEqual(
      [
        'claudio:decision-delete',
        'claudio:decision-save',
        'claudio:decisions',
        'claudio:hook-apply',
        'claudio:hook-propose',
        'claudio:setup',
        'claudio:start',
        'claudio:usage',
        'claudio:what-would-happen',
      ].sort(),
    )
  })

  it('setup scans the temp claude home and strips skill bodies', async () => {
    const res = (await h.call('claudio:setup')) as { claudeHome: string; claudeMds: unknown[]; graph: { nodes: unknown[] }; skills: object[] }
    expect(res.claudeHome).toBe(claudeHome)
    expect(res.claudeMds.length).toBeGreaterThan(0)
    expect(res.graph.nodes.length).toBeGreaterThan(0)
    for (const s of res.skills) expect(s).not.toHaveProperty('body')
    const withProject = (await h.call('claudio:setup', { project })) as { projectDir?: string }
    expect(withProject.projectDir).toBe(project)
  })

  it('setup rejects unknown keys and a relative or missing project', async () => {
    await expect(h.call('claudio:setup', { project: 'relative' })).rejects.toThrow(/invalid folder/)
    await expect(h.call('claudio:setup', { project: join(env.dir, 'nope') })).rejects.toThrow(/does not exist/)
    await expect(h.call('claudio:setup', { extra: 1 })).rejects.toThrow(/invalid request/)
  })

  it('usage validates dates and aggregates the range with the background share', async () => {
    await expect(h.call('claudio:usage', { from: 'x', to: '2026-11-26' })).rejects.toThrow(/invalid request/)
    await expect(h.call('claudio:usage', { from: '2026-11-27', to: '2026-11-26' })).rejects.toThrow(/after to/)
    const line = (day: string, out: number, cwd: string): string =>
      JSON.stringify({ type: 'assistant', cwd, sessionId: 's', timestamp: `${day}T10:00:00Z`, message: { usage: { input_tokens: 10, output_tokens: out } } })
    const dir = join(projectsRoot, 'A--Documents-App')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'fg.jsonl'), [line('2026-11-25', 30, 'A:\\Documents\\App'), line('2026-11-20', 500, 'A:\\Documents\\App')].join('\n'))
    await writeFile(join(dir, 'bg.jsonl'), line('2026-11-25', 10, 'C:\\Temp\\aos-claude-abc') + '\n')
    const res = (await h.call('claudio:usage', { from: '2026-11-24', to: '2026-11-26' })) as {
      byDay: Record<string, unknown>
      total: { foreground: { output: number }; background: { output: number } }
      backgroundShare: number
      sessions: unknown[]
    }
    expect(Object.keys(res.byDay)).toEqual(['2026-11-25'])
    expect(res.total.foreground.output).toBe(30)
    expect(res.total.background.output).toBe(10)
    expect(res.backgroundShare).toBeCloseTo(20 / 60)
    expect(res.sessions).toHaveLength(2)
  })

  it('decisions validate the scope: global, or a folder with a CLAUDE.md', async () => {
    expect(await h.call('claudio:decisions', { scope: 'global' })).toEqual([])
    const bare = join(env.dir, 'bare')
    await mkdir(bare)
    await expect(h.call('claudio:decisions', { scope: bare })).rejects.toThrow(/no CLAUDE\.md/)
    await expect(h.call('claudio:decisions', { scope: 'somewhere' })).rejects.toThrow(/invalid folder/)
    await expect(h.call('claudio:decisions', { scope: join(env.dir, 'missing') })).rejects.toThrow(/does not exist/)
    await expect(h.call('claudio:decisions', { scope: 'global', x: 1 })).rejects.toThrow(/invalid request/)
  })

  it('decision save/delete touch only the managed section and back up the file', async () => {
    const before = await readFile(join(project, 'CLAUDE.md'), 'utf8')
    const saved = (await h.call('claudio:decision-save', { scope: project, decision: { when: 'I run a deploy', action: 'ask first' } })) as { id: string }
    const after = await readFile(join(project, 'CLAUDE.md'), 'utf8')
    expect(after.startsWith(before)).toBe(true)
    const section = after.slice(before.length)
    expect(section).toContain(DECISIONS_START)
    expect(section).toContain(DECISIONS_END)
    expect(section).toContain('When I run a deploy, ask first.')
    expect((await readdir(join(userData, 'claudio-backups'))).length).toBe(1)
    expect(await h.call('claudio:decisions', { scope: project })).toHaveLength(1)

    await h.call('claudio:decision-delete', { scope: project, id: saved.id })
    const end = await readFile(join(project, 'CLAUDE.md'), 'utf8')
    expect(end.startsWith(before)).toBe(true)
    expect(end).not.toContain('When I run a deploy')
    // The global file and the real ~/.claude were never touched.
    expect(await readFile(join(claudeHome, 'CLAUDE.md'), 'utf8')).toBe('# Global\n- Always be calm\n')
  })

  it('decision save rejects bad input', async () => {
    await expect(h.call('claudio:decision-save', { scope: project, decision: { when: '', action: 'x' } })).rejects.toThrow(/invalid request/)
    await expect(h.call('claudio:decision-save', { scope: project, decision: { id: '../x', when: 'a', action: 'b' } })).rejects.toThrow(/invalid request/)
    await expect(h.call('claudio:decision-delete', { scope: project, id: 'a b' })).rejects.toThrow(/invalid request/)
  })

  it('hook propose shows a patch; apply refuses a bad token and accepts the real one', async () => {
    const d = (await h.call('claudio:decision-save', { scope: project, decision: { when: 'before I run "git push --force"', action: 'ask me first' } })) as { id: string }
    const proposal = (await h.call('claudio:hook-propose', { decisionId: d.id, scope: project })) as { ok: true; patch: { file: string }; token: string; preview: string }
    expect(proposal.ok).toBe(true)
    expect(proposal.patch.file).toBe(join(project, '.claude', 'settings.json'))
    await expect(readFile(proposal.patch.file, 'utf8')).rejects.toThrow() // propose never writes

    await expect(h.call('claudio:hook-apply', { patch: proposal.patch, token: 'bad' })).rejects.toThrow(/token/)
    const tampered = { ...proposal.patch, file: join(claudeHome, 'settings.json') }
    await expect(h.call('claudio:hook-apply', { patch: tampered, token: proposal.token })).rejects.toThrow(/token/)
    await expect(readFile(proposal.patch.file, 'utf8')).rejects.toThrow()

    expect(await h.call('claudio:hook-apply', { patch: proposal.patch, token: proposal.token })).toEqual({ written: true, file: proposal.patch.file })
    expect(JSON.parse(await readFile(proposal.patch.file, 'utf8')).hooks.PreToolUse).toHaveLength(1)
    await expect(h.call('claudio:hook-propose', { decisionId: 'nope', scope: project })).rejects.toThrow(/unknown decision/)
  })

  it('hook propose reports a decision that is not a fixed command', async () => {
    const d = (await h.call('claudio:decision-save', { scope: project, decision: { when: 'the task is large', action: 'plan first' } })) as { id: string }
    expect(await h.call('claudio:hook-propose', { decisionId: d.id, scope: project })).toMatchObject({ ok: false })
  })

  it('what-would-happen sends the graph as code, the task as instruction, and parses the answer', async () => {
    run.mockResolvedValue({ ok: true, provider: 'claude', output: '{"path": ["claude-md:global", "bogus"], "explanation": "Global rules apply."}', durationMs: 1 })
    const res = await h.call('claudio:what-would-happen', { task: 'fix the login bug' })
    expect(res).toEqual({ path: ['claude-md:global'], explanation: 'Global rules apply.' })
    const req = run.mock.calls[0]?.[0] as { task: string; input: { source: string; text: string }[] }
    expect(req.task).toBe('what-would-happen')
    expect(req.input.map((p) => p.source)).toEqual(['code', 'instruction', 'instruction'])
    expect(req.input[0]?.text).toContain('claude-md:global')
    expect(req.input[1]?.text).toBe('fix the login bug')
  })

  it('what-would-happen validates and surfaces a failed AI run', async () => {
    await expect(h.call('claudio:what-would-happen', { task: '' })).rejects.toThrow(/invalid request/)
    await expect(h.call('claudio:what-would-happen', { task: 'x'.repeat(2001) })).rejects.toThrow(/invalid request/)
    run.mockResolvedValue({ ok: false, provider: 'claude', error: 'provider down', durationMs: 1 })
    await expect(h.call('claudio:what-would-happen', { task: 'x' })).rejects.toThrow(/provider down/)
  })

  it('start validates the folder and launches claude there', async () => {
    await expect(h.call('claudio:start', { folder: 'rel' })).rejects.toThrow(/invalid folder/)
    await expect(h.call('claudio:start', { folder: join(env.dir, 'missing') })).rejects.toThrow(/does not exist/)
    await expect(h.call('claudio:start', { folder: project, extra: 1 })).rejects.toThrow(/invalid request/)
    expect(execFile).not.toHaveBeenCalled()
    const res = (await h.call('claudio:start', { folder: project })) as { ok: boolean }
    expect(res.ok).toBe(true)
    expect(execFile).toHaveBeenCalled()
    expect(JSON.stringify(execFile.mock.calls)).toContain('claude')
  })
})
