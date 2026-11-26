export type Scope = 'global' | 'project'

export const DECISIONS_START = '<!-- AlessandrOS:decisions:start -->'
export const DECISIONS_END = '<!-- AlessandrOS:decisions:end -->'

/** FR-CLA-08: when + action, scope is 'global' or the project folder it is written into. */
export interface Decision {
  id: string
  when: string
  action: string
  scope: string
}

export interface RuleInfo {
  text: string
  line: number
  kind: 'bullet' | 'heading'
}

export interface ClaudeMdInfo {
  scope: Scope
  source: string
  rules: RuleInfo[]
  decisions: Decision[]
}

export interface SkillInfo {
  name: string
  description: string
  scope: Scope
  origin: 'user' | 'project' | 'plugin'
  source: string
  body: string
}

export interface AgentInfo {
  name: string
  description: string
  scope: Scope
  source: string
  body: string
}

export interface HookInfo {
  event: string
  /** Empty string = every tool. */
  matcher: string
  command: string
  scope: Scope
  source: string
  index: number
}

export interface SetupScan {
  claudeHome: string
  projectDir?: string
  claudeMds: ClaudeMdInfo[]
  skills: SkillInfo[]
  agents: AgentInfo[]
  hooks: HookInfo[]
}

export type NodeKind = 'claude-md' | 'rule' | 'skill' | 'agent' | 'hook' | 'decision' | 'tool'

export interface GraphNode {
  id: string
  kind: NodeKind
  label: string
  scope: Scope
  source: string
  line?: number
  description?: string
}

export interface GraphEdge {
  from: string
  to: string
  kind: 'decides' | 'always'
}

export interface SetupGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
}
