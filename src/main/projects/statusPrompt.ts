/** Fixed prompt for FR-FAB-06. `sessionFiles` are Claude Code session logs of this project (read-only). */
export function buildStatusPrompt(projectName: string, sessionFiles: string[], today: string): string {
  const sessions = sessionFiles.length
    ? sessionFiles.map((f) => `- ${f}`).join('\n')
    : '(no past Claude Code sessions found for this project)'
  return `You maintain the file STATUS.md in the current folder (project: ${projectName}).

1. Read the repository: README, key source files, recent changes.
2. Read the past Claude Code sessions of this project. You may read these files (JSONL logs; read, never modify):
${sessions}
3. Write STATUS.md (overwrite or update it) with exactly this structure and nothing else:

# ${projectName}: Status
Last updated: ${today} by AlessandrOS

## Goal
One or two sentences: what this project is for and the current aim.
## To-dos
- [ ] open task
- [x] finished task (keep only a few recent ones)
## Open
- open question, blocker or decision
## Recent progress
- what changed recently, newest first

Rules: keep every existing to-do that is still relevant; keep bullets short; use only these sections in this order; do not edit any other file. Reply with one short sentence when done.`
}
