import { describe, expect, it } from 'vitest'
import type { ChatOrgData, ChatSession } from '../../src/main/chats/types'
import type { GraphEdge, GraphNode } from '../../src/main/claudio/types'
import type { ClaudioSetupResponse } from '../../src/main/wiring/types'
import {
  NODE_H,
  NODE_W,
  activityText,
  chatTitle,
  dayBars,
  edgePath,
  filterGroups,
  folderCounts,
  formatTokens,
  lastDays,
  layoutGraph,
  litFromPath,
  nodeDetail,
  pathThrough,
  percent,
  projectName,
  projectRows,
  withContainment,
  wwhFailure,
} from '../../src/renderer/claudio/model'

const session = (id: string, over: Partial<ChatSession> = {}): ChatSession => ({
  id,
  file: `${id}.jsonl`,
  cwd: 'C:\\p',
  project: 'C:\\p',
  isWorktree: false,
  startedAt: '2026-11-20T10:00:00.000Z',
  lastAt: '2026-11-20T11:00:00.000Z',
  messageCount: 4,
  firstUserText: 'fix the   build',
  ...over,
})
const emptyOrg = (): ChatOrgData => ({ folders: [], chatFolder: {}, customTitles: {}, generated: {} })

describe('chats', () => {
  it('title: custom, then valid generated, then first user text', () => {
    const s = session('a')
    expect(chatTitle(s, emptyOrg())).toBe('fix the build')
    const gen = { ...emptyOrg(), generated: { a: { lastAt: s.lastAt, title: 'Build fix' } } }
    expect(chatTitle(s, gen)).toBe('Build fix')
    const stale = { ...emptyOrg(), generated: { a: { lastAt: '2026-01-01T00:00:00.000Z', title: 'Old' } } }
    expect(chatTitle(s, stale)).toBe('fix the build')
    expect(chatTitle(s, { ...gen, customTitles: { a: 'Mine' } })).toBe('Mine')
    expect(chatTitle(session('b', { firstUserText: '' }), emptyOrg())).toBe('Untitled chat')
    expect(chatTitle(session('c', { firstUserText: 'x'.repeat(200) }), emptyOrg()).length).toBe(80)
  })
  it('project names and activity text', () => {
    expect(projectName('C:\\Users\\a\\proj\\')).toBe('proj')
    const now = new Date('2026-11-27T12:00:00.000Z')
    expect(activityText('2026-11-27T11:58:00.000Z', now)).toBe('2 min ago')
    expect(activityText('2026-11-27T09:00:00.000Z', now)).toBe('3 h ago')
    expect(activityText('2026-11-24T12:00:00.000Z', now)).toBe('3 days ago')
    expect(activityText('nope', now)).toBe('unknown')
  })
  it('filters by project and folder and drops empty groups', () => {
    const groups = [
      { project: 'P1', sessions: [session('a'), session('b')] },
      { project: 'P2', sessions: [session('c')] },
    ]
    const org: ChatOrgData = { ...emptyOrg(), folders: [{ id: 'f1', name: 'Uni' }], chatFolder: { a: 'f1', c: 'f1' } }
    expect(filterGroups(groups, org, { project: null, folder: null })).toHaveLength(2)
    expect(filterGroups(groups, org, { project: 'P2', folder: null }).map((g) => g.project)).toEqual(['P2'])
    expect(filterGroups(groups, org, { project: null, folder: 'f1' }).map((g) => g.sessions.length)).toEqual([1, 1])
    expect(filterGroups(groups, org, { project: null, folder: 'none' }).map((g) => g.sessions[0]?.id)).toEqual(['b'])
    expect(folderCounts(groups, org)).toEqual({ all: 3, none: 1, byFolder: { f1: 2 } })
  })
})

const node = (id: string, kind: GraphNode['kind'], scope: GraphNode['scope'] = 'global', extra: Partial<GraphNode> = {}): GraphNode => ({
  id,
  kind,
  label: id,
  scope,
  source: `${id}.md`,
  ...extra,
})
const nodes: GraphNode[] = [
  node('claude-md:global', 'claude-md'),
  node('rule:global:3', 'rule', 'global', { line: 3 }),
  node('skill:global:ui', 'skill'),
  node('skill:global:a', 'skill'),
  node('hook:global:s:0', 'hook'),
  node('tool:Bash', 'tool'),
  node('agent:global:x', 'agent', 'project'),
]
const edges: GraphEdge[] = [
  { from: 'rule:global:3', to: 'skill:global:ui', kind: 'decides' },
  { from: 'skill:global:ui', to: 'skill:global:a', kind: 'decides' },
  { from: 'hook:global:s:0', to: 'tool:Bash', kind: 'always' },
]

describe('setup graph', () => {
  it('adds always-edges from a CLAUDE.md to its rules', () => {
    const all = withContainment(nodes, edges)
    expect(all).toContainEqual({ from: 'claude-md:global', to: 'rule:global:3', kind: 'always' })
    expect(all).toHaveLength(edges.length + 1)
  })
  it('lays out columns by kind and drops empty ones', () => {
    const l = layoutGraph(nodes, withContainment(nodes, edges))
    expect(l.columns.map((c) => c.title)).toEqual(['CLAUDE.md files', 'Rules and decisions', 'Skills', 'Agents and hooks', 'Tools'])
    const x = (id: string): number => l.byId.get(id)?.x ?? -1
    expect(x('claude-md:global')).toBeLessThan(x('rule:global:3'))
    expect(x('rule:global:3')).toBeLessThan(x('skill:global:ui'))
    expect(x('skill:global:ui')).toBe(x('skill:global:a'))
    expect(l.byId.get('skill:global:a')?.y).toBeGreaterThan(l.byId.get('skill:global:ui')?.y ?? 0)
    const small = layoutGraph([node('claude-md:global', 'claude-md'), node('skill:global:a', 'skill')], [])
    expect(small.columns).toHaveLength(2)
    expect(layoutGraph([], []).nodes).toEqual([])
  })
  it('ignores edges with a missing end', () => {
    const l = layoutGraph(nodes.slice(0, 2), [{ from: nodes[0]?.id ?? '', to: 'gone', kind: 'always' }])
    expect(l.edges).toEqual([])
  })
  it('edge paths run right-to-left sides, or loop for same-column links', () => {
    const l = layoutGraph(nodes, edges)
    const ui = l.byId.get('skill:global:ui')
    const a = l.byId.get('skill:global:a')
    const rule = l.byId.get('rule:global:3')
    if (!ui || !a || !rule) throw new Error('missing node')
    expect(edgePath(rule, ui)).toMatch(new RegExp(`^M${rule.x + NODE_W} ${rule.y + NODE_H / 2} C`))
    expect(edgePath(rule, ui)).toContain(`${ui.x} ${ui.y + NODE_H / 2}`)
    expect(edgePath(ui, a)).toMatch(/^M\d+ \d+ C\d+ \d+ \d+ \d+ \d+ \d+$/)
  })
  it('lights the whole path through a node, both ways', () => {
    const lit = pathThrough('skill:global:ui', withContainment(nodes, edges))
    expect([...lit.nodes].sort()).toEqual(['claude-md:global', 'rule:global:3', 'skill:global:a', 'skill:global:ui'])
    expect(lit.edges.size).toBe(3)
    expect(pathThrough('tool:Bash', edges).nodes).toEqual(new Set(['tool:Bash', 'hook:global:s:0']))
    expect(pathThrough('alone', edges).nodes).toEqual(new Set(['alone']))
  })
  it('lights the answer: returned nodes and the edges between them', () => {
    const lit = litFromPath(['rule:global:3', 'skill:global:ui', 'ghost'], edges)
    expect(lit.edges).toEqual(new Set(['rule:global:3>skill:global:ui']))
  })
  it('node detail uses the exact rule text, not the clipped label', () => {
    const setup = {
      claudeHome: 'h',
      claudeMds: [
        {
          scope: 'global',
          source: 'rule:global:3.md',
          rules: [{ text: 'the full rule text', line: 3, kind: 'bullet' }],
          decisions: [{ id: 'd1', when: 'I ask', action: 'use ui', scope: 'global' }],
        },
      ],
      skills: [],
      agents: [],
      hooks: [{ event: 'PreToolUse', matcher: 'Bash', command: 'echo', scope: 'global', source: 's', index: 0 }],
      graph: { nodes: [], edges: [] },
    } as unknown as ClaudioSetupResponse
    expect(nodeDetail(node('rule:global:3', 'rule', 'global', { line: 3, label: 'the full…' }), setup).parts[0]).toEqual({ label: 'Rule text, line 3', text: 'the full rule text' })
    expect(nodeDetail(node('decision:d1', 'decision'), setup).parts).toEqual([
      { label: 'When', text: 'I ask' },
      { label: 'Then', text: 'use ui' },
    ])
    const hook = nodeDetail(node('hook:global:s:0', 'hook'), setup)
    expect(hook.title).toBe('PreToolUse hook')
    expect(hook.parts[1]?.text).toBe('echo')
    expect(nodeDetail(node('skill:global:ui', 'skill', 'project', { description: 'Does UI' }), setup)).toMatchObject({ kind: 'Skill', scope: 'project', parts: [{ label: 'Description', text: 'Does UI' }] })
  })
  it('a missing Claude CLI is a calm message, other failures are shown', () => {
    expect(wwhFailure('claudio:what-would-happen: Claude CLI not found').calm).toBe(true)
    expect(wwhFailure('claudio:what-would-happen: queued for a later retry').calm).toBe(true)
    const other = wwhFailure("Error invoking remote method 'claudio:what-would-happen': Error: claudio:what-would-happen: bad answer")
    expect(other).toEqual({ calm: false, text: 'bad answer' })
  })
})

const tok = (input: number, output = 0, cacheCreation = 0, cacheRead = 0) => ({ input, output, cacheCreation, cacheRead, messages: 1 })
const zero = tok(0)

describe('usage', () => {
  it('lists consecutive Vienna days ending today, across a month boundary', () => {
    const days = lastDays(new Date('2026-12-02T10:00:00.000Z'), 5)
    expect(days).toEqual(['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'])
    expect(lastDays(new Date('2026-11-27T23:30:00.000Z'), 1)).toEqual(['2026-11-28'])
    expect(lastDays(new Date('2026-11-27T12:00:00.000Z'), 30)).toHaveLength(30)
  })
  it('one bar per day, zero where nothing was used', () => {
    const bars = dayBars(['2026-11-26', '2026-11-27'], { '2026-11-27': { foreground: tok(10, 5, 1, 4), background: tok(3) } })
    expect(bars).toEqual([
      { day: '2026-11-26', foreground: 0, background: 0 },
      { day: '2026-11-27', foreground: 20, background: 3 },
    ])
  })
  it('project rows sum both sides, largest first', () => {
    const rows = projectRows({
      small: { foreground: tok(1), background: zero },
      big: { foreground: tok(100, 50, 10, 5), background: tok(20, 5) },
    })
    expect(rows.map((r) => r.project)).toEqual(['big', 'small'])
    expect(rows[0]).toEqual({ project: 'big', input: 120, output: 55, cacheWrite: 10, cacheRead: 5, total: 190, background: 25 })
  })
  it('formats tokens and percentages', () => {
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(999)).toBe('999')
    expect(formatTokens(1500)).toBe('1.5 k')
    expect(formatTokens(48_000)).toBe('48 k')
    expect(formatTokens(2_340_000)).toBe('2.3 M')
    expect(formatTokens(1_200_000_000)).toBe('1.2 B')
    expect(percent(0.256)).toBe('26%')
  })
})
