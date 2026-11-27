import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  DECISIONS_END,
  DECISIONS_START,
  applyHook,
  buildGraph,
  deleteDecision,
  listDecisions,
  mentions,
  parseDecisions,
  parseFrontmatter,
  parseRules,
  parseWhatWouldHappen,
  proposeHook,
  saveDecision,
  scanSetup,
  scanUsage,
  watchSetup,
  whatWouldHappenPrompt,
} from '../../../src/main/claudio/index'
import type { DecisionStore, SetupGraph } from '../../../src/main/claudio/index'

const roots: string[] = []
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'aos-claudio-test-'))
  roots.push(d)
  return d
}
function put(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

function store(): DecisionStore & { home: string; proj: string } {
  const base = tmp()
  const home = join(base, 'home')
  const proj = join(base, 'proj')
  mkdirSync(home)
  mkdirSync(proj)
  return { claudeHome: home, backupDir: join(base, 'userData', 'backups'), home, proj }
}

describe('frontmatter and rules', () => {
  it('parses name and description, tolerates missing and broken frontmatter', () => {
    expect(parseFrontmatter('---\nname: pr\ndescription: Write a PR body.\n---\nBody')).toEqual({
      name: 'pr',
      description: 'Write a PR body.',
      body: 'Body',
    })
    expect(parseFrontmatter('---\r\nname: x\r\n---\r\nB').name).toBe('x')
    expect(parseFrontmatter('no frontmatter').body).toBe('no frontmatter')
    expect(parseFrontmatter('---\ndescription: only\n---\nB').name).toBeUndefined()
    expect(parseFrontmatter('---\nname: [unclosed\n---\nB').body).toBe('B')
  })

  it('extracts top-level bullets and headings with lines, skipping fences and the managed section', () => {
    const text = [
      '# Title',
      '- Use `pr` for PRs',
      '  - nested ignored',
      '```',
      '- in fence',
      '```',
      '1. numbered',
      DECISIONS_START,
      '- When x, do y. <!-- id:a -->',
      DECISIONS_END,
      '## After',
    ].join('\n')
    expect(parseRules(text).map((r) => [r.kind, r.text, r.line])).toEqual([
      ['heading', 'Title', 1],
      ['bullet', 'Use `pr` for PRs', 2],
      ['bullet', 'numbered', 7],
      ['heading', 'After', 11],
    ])
  })
})

describe('setup scan and graph', () => {
  function fixture(): { home: string; proj: string } {
    const base = tmp()
    const home = join(base, 'home')
    const proj = join(base, 'proj')
    put(join(home, 'CLAUDE.md'), '- Write PR text with the `pr` skill\n- Ask `reviewer` before merge\n- Plain project stuff\n')
    put(join(home, 'skills', 'pr', 'SKILL.md'), '---\nname: pr\ndescription: PR body.\n---\nAfter this run /verify.')
    put(join(home, 'skills', 'verify', 'SKILL.md'), '---\nname: verify\ndescription: Verify.\n---\nThe project is checked.')
    put(join(home, 'skills', 'noname', 'SKILL.md'), 'just text')
    put(join(home, 'plugins', 'cache', 'p1', '1.0', 'skills', 'plug-skill', 'SKILL.md'), '---\nname: plug-skill\ndescription: From plugin.\n---\nx')
    put(join(home, 'plugins', 'cache', 'p1', 'node_modules', 'skills', 'bad', 'SKILL.md'), '---\nname: bad\n---\n')
    put(join(home, 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: Reviews code.\n---\nbody')
    put(
      join(home, 'settings.json'),
      JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash|Edit', hooks: [{ type: 'command', command: 'echo hi' }] }] } }),
    )
    put(join(home, 'settings.local.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'beep' }] }] } }))
    put(join(proj, 'CLAUDE.md'), '- Project rule: use the verify skill\n')
    put(join(proj, '.claude', 'skills', 'local', 'SKILL.md'), '---\nname: local\ndescription: Local.\n---\n')
    put(join(proj, '.claude', 'agents', 'helper.md'), '---\ndescription: Helps.\n---\n')
    return { home, proj }
  }

  it('discovers CLAUDE.md, user/project/plugin skills, agents and hooks', async () => {
    const { home, proj } = fixture()
    const s = await scanSetup({ claudeHome: home, projectDir: proj })
    expect(s.claudeMds.map((m) => m.scope)).toEqual(['global', 'project'])
    const byName = Object.fromEntries(s.skills.map((k) => [k.name, k]))
    expect(Object.keys(byName).sort()).toEqual(['local', 'noname', 'plug-skill', 'pr', 'verify'])
    expect(byName['plug-skill']?.origin).toBe('plugin')
    expect(byName['local']?.scope).toBe('project')
    expect(byName['noname']?.description).toBe('')
    expect(s.agents.map((a) => a.name).sort()).toEqual(['helper', 'reviewer'])
    expect(s.hooks.map((h) => `${h.event}:${h.matcher}`).sort()).toEqual(['PreToolUse:Bash|Edit', 'Stop:'])
  })

  it('builds mention edges, hook edges, and no false edge for substrings', async () => {
    const { home, proj } = fixture()
    const g = buildGraph(await scanSetup({ claudeHome: home, projectDir: proj }))
    const has = (from: string, to: string, kind: string): boolean => g.edges.some((e) => e.from === from && e.to === to && e.kind === kind)
    expect(has('rule:global:1', 'skill:global:pr', 'decides')).toBe(true)
    expect(has('rule:global:2', 'agent:global:reviewer', 'decides')).toBe(true)
    expect(has('skill:global:pr', 'skill:global:verify', 'decides')).toBe(true)
    // "project" must not link to skill "pr"; "checked" body of verify mentions nothing.
    expect(g.edges.some((e) => e.from === 'rule:global:3')).toBe(false)
    expect(g.edges.some((e) => e.from === 'skill:global:verify')).toBe(false)
    // project rule mentions verify
    expect(has('rule:project:1', 'skill:global:verify', 'decides')).toBe(true)
    const hook = g.nodes.find((n) => n.kind === 'hook' && n.label.startsWith('PreToolUse'))
    expect(hook).toBeDefined()
    expect(has((hook as { id: string }).id, 'tool:Bash', 'always')).toBe(true)
    expect(has((hook as { id: string }).id, 'tool:Edit', 'always')).toBe(true)
    expect(g.nodes.find((n) => n.id === 'skill:project:local')?.scope).toBe('project')
  })

  it('global view drops project nodes and their edges', async () => {
    const { home, proj } = fixture()
    const scan = await scanSetup({ claudeHome: home, projectDir: proj })
    const g = buildGraph(scan, 'global')
    expect(g.nodes.every((n) => n.scope === 'global')).toBe(true)
    expect(g.edges.every((e) => !e.from.includes('project') && !e.to.includes('project'))).toBe(true)
  })

  it('mentions respects word boundaries', () => {
    expect(mentions('the project plan', 'pr')).toBe(false)
    expect(mentions('pr-review style', 'pr')).toBe(false)
    expect(mentions('use /pr now', 'pr')).toBe(true)
    expect(mentions('use `pr`.', 'pr')).toBe(true)
    expect(mentions('a (c++) thing', 'c++')).toBe(false)
    expect(mentions('the pr skill and the pr agent', 'pr')).toBe(true)
    // plain common words never match
    for (const w of ['run', 'init', 'loop', 'research', 'simplify']) {
      expect(mentions(`please ${w} it, then ${w}`, w)).toBe(false)
      expect(mentions(`use \`${w}\` here`, w)).toBe(true)
      expect(mentions(`use /${w} here`, w)).toBe(true)
      expect(mentions(`the ${w} skill`, w)).toBe(true)
    }
    // distinctive names match as plain words, still on word boundaries
    expect(mentions('go via frontend-chain first', 'frontend-chain')).toBe(true)
    expect(mentions('see anthropic-skills:docx now', 'anthropic-skills:docx')).toBe(true)
    expect(mentions('my-frontend-chain-x', 'frontend-chain')).toBe(false)
  })

  it('decision nodes appear in the graph and link to their target', async () => {
    const st = store()
    put(join(st.home, 'skills', 'pr', 'SKILL.md'), '---\nname: pr\n---\n')
    await saveDecision(st, { id: 'd1', when: 'a PR is opened', action: 'use the pr skill', scope: 'global' })
    const g = buildGraph(await scanSetup({ claudeHome: st.home }))
    expect(g.edges).toContainEqual({ from: 'decision:d1', to: 'skill:global:pr', kind: 'decides' })
    expect(g.nodes.filter((n) => n.kind === 'rule')).toHaveLength(0)
  })
})

describe('decision section', () => {
  const START = DECISIONS_START
  const END = DECISIONS_END

  it('creates the section at the end, leaving existing text untouched, and backs up', async () => {
    const st = store()
    const file = join(st.home, 'CLAUDE.md')
    const original = '# Mine\n- keep me\n'
    writeFileSync(file, original)
    const d = await saveDecision(st, { when: 'before git push', action: 'run the tests', scope: 'global' })
    const after = readFileSync(file, 'utf8')
    expect(after.startsWith(original)).toBe(true)
    expect(after).toContain(`${START}\n- When before git push, run the tests. <!-- id:${d.id} -->\n${END}\n`)
    const backups = readdirSync(st.backupDir)
    expect(backups).toHaveLength(1)
    expect(readFileSync(join(st.backupDir, backups[0] as string), 'utf8')).toBe(original)
  })

  it('creates a missing CLAUDE.md for a project scope (no backup needed)', async () => {
    const st = store()
    await saveDecision(st, { id: 'p1', when: 'x', action: 'y', scope: st.proj })
    expect(existsSync(join(st.proj, 'CLAUDE.md'))).toBe(true)
    expect(existsSync(st.backupDir)).toBe(false)
    expect((await listDecisions(st, st.proj)).map((d) => d.id)).toEqual(['p1'])
  })

  it('updates, deletes, is idempotent, and never alters outside text', async () => {
    const st = store()
    const file = join(st.home, 'CLAUDE.md')
    const before = '# Top\r\n\r\n- a rule\r\n\r\n'
    const tail = '\r\n## Tail\r\n- end'
    writeFileSync(file, before + START + '\r\n' + END + tail)
    await saveDecision(st, { id: 'one', when: 'A', action: 'do 1', scope: 'global' })
    await saveDecision(st, { id: 'two', when: 'B', action: 'do 2.', scope: 'global' })
    let t = readFileSync(file, 'utf8')
    expect(t.startsWith(before + START)).toBe(true)
    expect(t.endsWith(END + tail)).toBe(true)
    expect(t).not.toMatch(/[^\r]\n/) // CRLF preserved everywhere
    expect((await listDecisions(st, 'global')).map((d) => d.action)).toEqual(['do 1', 'do 2'])

    await saveDecision(st, { id: 'one', when: 'A', action: 'do 1 better', scope: 'global' })
    expect((await listDecisions(st, 'global')).map((d) => d.action)).toEqual(['do 1 better', 'do 2'])

    const backupsBefore = readdirSync(st.backupDir).length
    const snapshot = readFileSync(file, 'utf8')
    await saveDecision(st, { id: 'two', when: 'B', action: 'do 2', scope: 'global' }) // same content
    expect(readFileSync(file, 'utf8')).toBe(snapshot)
    expect(readdirSync(st.backupDir)).toHaveLength(backupsBefore) // no write, no backup

    await deleteDecision(st, 'global', 'one')
    await deleteDecision(st, 'global', 'two')
    await deleteDecision(st, 'global', 'two') // already gone
    t = readFileSync(file, 'utf8')
    expect(t).toBe(before + START + '\r\n' + END + tail)
  })

  it('round-trips commas in the condition and strips comment markers', async () => {
    const st = store()
    await saveDecision(st, { id: 'c', when: 'tests fail, twice', action: 'stop, then ask', scope: 'global' })
    await saveDecision(st, { id: 'e', when: 'x <!-- evil -->', action: 'y', scope: 'global' })
    const list = await listDecisions(st, 'global')
    expect(list.find((d) => d.id === 'c')).toMatchObject({ when: 'tests fail, twice', action: 'stop, then ask' })
    expect(list.find((d) => d.id === 'e')?.when).toBe('x evil')
    const raw = readFileSync(join(st.home, 'CLAUDE.md'), 'utf8')
    expect(raw.split(END)).toHaveLength(2)
  })

  it('delete on a file without a section writes nothing; broken markers throw without writing', async () => {
    const st = store()
    const file = join(st.home, 'CLAUDE.md')
    writeFileSync(file, '- hi\n')
    await deleteDecision(st, 'global', 'nope')
    expect(readFileSync(file, 'utf8')).toBe('- hi\n')
    expect(existsSync(st.backupDir)).toBe(false)
    writeFileSync(file, `- hi\n${START}\n- When a, b. <!-- id:z -->\n`)
    await expect(saveDecision(st, { when: 'a', action: 'b', scope: 'global' })).rejects.toThrow(/marker/)
    expect(readFileSync(file, 'utf8')).toContain('id:z')
    await expect(saveDecision(st, { when: '', action: 'b', scope: 'global' })).rejects.toThrow()
    await expect(saveDecision(st, { id: 'bad id', when: 'a', action: 'b', scope: 'global' })).rejects.toThrow()
  })

  it('parseDecisions ignores non-decision lines in the section', () => {
    const t = `${START}\n- random\n- When a, b. <!-- id:k -->\n${END}`
    expect(parseDecisions(t, 'global')).toEqual([{ id: 'k', when: 'a', action: 'b', scope: 'global' }])
  })

  it('concurrent saves are not lost', async () => {
    const st = store()
    await Promise.all(
      Array.from({ length: 6 }, (_, i) => saveDecision(st, { id: `c${i}`, when: `w${i}`, action: `a${i}`, scope: 'global' })),
    )
    expect(await listDecisions(st, 'global')).toHaveLength(6)
  })
})

describe('hooks', () => {
  const decision = { id: 'h1', when: 'before `git push`', action: 'run the tests', scope: 'global' }

  it('proposes without writing, applies only with the matching token, merges idempotently', async () => {
    const st = store()
    const settings = join(st.home, 'settings.json')
    const orig = '{\r\n    "model": "x",\r\n    "hooks": {\r\n        "Stop": []\r\n    }\r\n}\r\n'
    writeFileSync(settings, orig)
    const p = proposeHook(decision, { claudeHome: st.home })
    if (!p.ok) throw new Error('expected a proposal')
    expect(readFileSync(settings, 'utf8')).toBe(orig)
    expect(p.patch.file).toBe(settings)
    expect(p.preview).toContain('PreToolUse')
    expect(p.patch.json.hooks.PreToolUse).toHaveLength(1)

    await expect(applyHook(p.patch, 'nope', st)).rejects.toThrow(/token/)
    const other = proposeHook({ ...decision, id: 'h2', when: 'before `git commit`' }, { claudeHome: st.home })
    if (!other.ok) throw new Error('expected a proposal')
    await expect(applyHook(p.patch, other.token, st)).rejects.toThrow(/token/)
    const tampered = { ...p.patch, file: join(st.home, 'settings.local.json') }
    await expect(applyHook(tampered, p.token, st)).rejects.toThrow()
    expect(existsSync(join(st.home, 'settings.local.json'))).toBe(false)
    expect(readFileSync(settings, 'utf8')).toBe(orig)

    expect(await applyHook(p.patch, p.token, st)).toEqual({ written: true, file: settings })
    const out = readFileSync(settings, 'utf8')
    const parsed = JSON.parse(out) as { model: string; hooks: { PreToolUse: unknown[]; Stop: unknown[] } }
    expect(parsed.model).toBe('x')
    expect(parsed.hooks.PreToolUse).toHaveLength(1)
    expect(out).toContain('\r\n        "Stop"') // indent and CRLF preserved
    expect(readdirSync(st.backupDir)).toHaveLength(1)
    expect(await applyHook(p.patch, p.token, st)).toMatchObject({ written: false })
    expect((JSON.parse(readFileSync(settings, 'utf8')) as typeof parsed).hooks.PreToolUse).toHaveLength(1)
  })

  it('the generated command asks only for the matching command', async () => {
    const st = store()
    const p = proposeHook(decision, { claudeHome: st.home })
    if (!p.ok) throw new Error('expected a proposal')
    const entry = p.patch.json.hooks.PreToolUse?.[0] as { matcher: string; hooks: { command: string }[] }
    expect(entry.matcher).toBe('Bash')
    const cmd = entry.hooks[0]?.command ?? ''
    const { spawnSync } = await import('node:child_process')
    const script = /^node -e "(.*)"$/s.exec(cmd)?.[1] ?? ''
    const run = (command: string): string =>
      spawnSync(process.execPath, ['-e', script], { input: JSON.stringify({ tool_input: { command } }), encoding: 'utf8' }).stdout
    expect(run('git push origin main')).toContain('"permissionDecision":"ask"')
    expect(run('git pusher')).toBe('')
    expect(run('git status')).toBe('')
  })

  it('refuses non-deterministic conditions and project scope maps to project settings.json', () => {
    const st = store()
    expect(proposeHook({ ...decision, when: 'the user seems unsure' }, { claudeHome: st.home }).ok).toBe(false)
    const p = proposeHook({ ...decision, scope: st.proj }, { claudeHome: st.home })
    expect(p.ok && p.patch.file).toBe(join(st.proj, '.claude', 'settings.json'))
  })

  it('creates settings.json (and folder) when missing; invalid JSON is not overwritten', async () => {
    const st = store()
    const p = proposeHook({ ...decision, scope: st.proj }, { claudeHome: st.home })
    if (!p.ok) throw new Error('expected a proposal')
    await applyHook(p.patch, p.token, st)
    expect(existsSync(p.patch.file)).toBe(true)
    const bad = proposeHook(decision, { claudeHome: st.home })
    if (!bad.ok) throw new Error('expected a proposal')
    writeFileSync(bad.patch.file, '{ not json')
    await expect(applyHook(bad.patch, bad.token, st)).rejects.toThrow()
    expect(readFileSync(bad.patch.file, 'utf8')).toBe('{ not json')
  })
})

describe('what would happen', () => {
  const graph: SetupGraph = {
    nodes: [
      { id: 'skill:global:pr', kind: 'skill', label: 'pr', scope: 'global', source: 's', description: 'PR body' },
      { id: 'rule:global:1', kind: 'rule', label: 'Use pr', scope: 'global', source: 'c', line: 1 },
    ],
    edges: [{ from: 'rule:global:1', to: 'skill:global:pr', kind: 'decides' }],
  }

  it('builds a compact prompt containing nodes, links and the task', () => {
    const p = whatWouldHappenPrompt('open a PR', graph)
    expect(p).toContain('[skill:global:pr] skill/global: pr - PR body')
    expect(p).toContain('rule:global:1 -may-> skill:global:pr')
    expect(p).toContain('<task>\nopen a PR\n</task>')
  })

  it('parses plain, fenced and noisy answers; drops unknown and duplicate ids', () => {
    const json = '{"path":["rule:global:1","skill:global:pr","skill:global:pr","ghost"],"explanation":" Because. "}'
    expect(parseWhatWouldHappen(json, graph)).toEqual({ path: ['rule:global:1', 'skill:global:pr'], explanation: 'Because.' })
    expect(parseWhatWouldHappen('Sure!\n```json\n' + json + '\n```\nbye', graph).path).toHaveLength(2)
    expect(parseWhatWouldHappen('{bad} then ' + json).path).toContain('ghost')
    expect(parseWhatWouldHappen('{"path":"nope","explanation":5}')).toEqual({ path: [], explanation: '' })
    expect(parseWhatWouldHappen('just prose, no json')).toEqual({ path: [], explanation: 'just prose, no json' })
    expect(parseWhatWouldHappen('')).toEqual({ path: [], explanation: '' })
    expect(parseWhatWouldHappen('[1,2]').path).toEqual([])
  })
})

describe('usage', () => {
  function line(o: Record<string, unknown>): string {
    return JSON.stringify(o)
  }
  function asst(ts: string, id: string, u: Record<string, number>, extra: Record<string, unknown> = {}): string {
    return line({ type: 'assistant', timestamp: ts, requestId: 'r' + id, message: { id, usage: u }, ...extra })
  }

  it('sums per day (Vienna), project and session; separates AlessandrOS background sessions', async () => {
    const root = tmp()
    const proj = 'C:\\Work\\App'
    const sb = 'C:\\Temp\\aos-claude-abc123'
    put(
      join(root, 'a', 's1.jsonl'),
      [
        line({ type: 'user', cwd: proj, timestamp: '2026-03-01T10:00:00Z', message: { content: 'hi' } }),
        asst('2026-03-01T10:00:01Z', 'm1', { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 }),
        // same message written twice (one line per content block): counted once
        asst('2026-03-01T10:00:02Z', 'm1', { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 }),
        // 23:30 UTC on Mar 1 is 00:30 Vienna on Mar 2
        asst('2026-03-01T23:30:00Z', 'm2', { input_tokens: 1, output_tokens: 2 }),
        'not json',
        line({ type: 'assistant', timestamp: '2026-03-02T01:00:00Z', message: { id: 'm3' } }), // no usage
      ].join('\n'),
    )
    put(
      join(root, 'b', 's2.jsonl'),
      [
        line({ type: 'user', cwd: `${proj}\\.claude\\worktrees\\wt1`, timestamp: '2026-03-02T09:00:00Z' }),
        asst('2026-03-02T09:00:01Z', 'm9', { input_tokens: 7, output_tokens: 3 }),
      ].join('\n'),
    )
    put(
      join(root, 'c', 's3.jsonl'),
      [
        line({ type: 'user', cwd: sb, timestamp: '2026-03-02T09:00:00Z' }),
        asst('2026-03-02T09:00:01Z', 'x1', { input_tokens: 50, output_tokens: 20 }),
      ].join('\n'),
    )
    const r = await scanUsage(root)
    expect(r.sessions).toHaveLength(3)
    const s1 = r.sessions.find((s) => s.id === 's1')
    expect(s1?.totals).toEqual({ input: 11, output: 7, cacheCreation: 100, cacheRead: 1000, messages: 2 })
    expect(s1?.byDay['2026-03-01']?.input).toBe(10)
    expect(s1?.byDay['2026-03-02']?.input).toBe(1)
    expect(r.sessions.find((s) => s.id === 's3')?.background).toBe(true)
    expect(r.byDay['2026-03-02']?.foreground.input).toBe(8) // m2 (1) + worktree session (7)
    expect(r.byDay['2026-03-02']?.background.input).toBe(50)
    expect(r.total.background.output).toBe(20)
    expect(r.total.foreground.messages).toBe(3)
    expect(r.byProject[proj]?.foreground.input).toBe(18) // worktree folded into the project
    expect(r.byProject['C:\\Temp\\aos-claude-abc123']?.background.input).toBe(50)
  })

  it('returns zeros for a missing root', async () => {
    const r = await scanUsage(join(tmp(), 'missing'))
    expect(r.sessions).toEqual([])
    expect(r.total.foreground.input).toBe(0)
  })
})

describe('watch', () => {
  it('fires onChange (debounced) after an external edit', async () => {
    const dir = tmp()
    const file = join(dir, 'CLAUDE.md')
    writeFileSync(file, '- a\n')
    let n = 0
    const w = watchSetup([file, join(dir, 'skills')], () => n++, 50)
    await w.ready
    // Under heavy parallel load Windows can drop the very first change event right after `ready`:
    // keep editing (a real user's edits keep coming too) until the debounced callback fires.
    for (let i = 0; i < 200 && n === 0; i++) {
      if (i % 10 === 0) writeFileSync(file, `- a\n- b ${i}\n`)
      await new Promise((r) => setTimeout(r, 100))
    }
    await w.close()
    expect(n).toBeGreaterThanOrEqual(1)
  }, 30_000)
})
