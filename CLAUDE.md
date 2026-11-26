# AlessandrOS

Personal full-screen "OS" app (Electron + React + TypeScript) for one user. What to build lives in
`SPECIFICATION.md` (source of truth); `REQUIREMENTS.md` records how decisions were reached.
Phase planning board: https://claude.ai/artifact/7zubaFNKMmPzdShrZnJyTb (cards = work packages).

## Agent Workflow
Follows the user-level `agentize` skill (fixed principles live there; this section is configuration).

### Config
- Builder runner: OpenCode, run as: `timeout 170 opencode run -m <model> --auto -f .briefs/<task>.md "Follow the attached brief exactly."`
  (verifier: add the patch as a second `-f .briefs/<task>.patch`). No output for 120 s or empty output = failure → failover.
- Briefs: `.briefs/<task>.md` (gitignored)
- Gate: `npm run check` = typecheck + lint + tests (set up in P1 M1); UI milestones also need `npm run build` (Electron) to pass.
  Until M1 creates it: "none exists".
- Protected branch: `main`; working branches per milestone, e.g. `p1-m1-foundation`; merge into `main` locally after the gate and audit pass.
- Push: allowed to working branches on the private GitHub repo once its remote is set (never to `main` directly). `gh`: not installed → print the compare link instead of opening PRs.
- Commits as the user only: existing git identity, no `Co-Authored-By: Claude`, no "Generated with Claude Code", never change git config.
- Risky areas (force NON_TRIVIAL/SIGNIFICANT): AI layer + privacy gate (BR-02); data layer, git history, backups, restore (BR-04, BR-11, FR-SYN-10..18); credential handling (BR-05); anything writing to `~/.claude` (BR-06); Tito recording; sync/conflict handling.
- Banned models: none so far (re-check with `opencode models` each session; there is no `--refresh` flag).
- Privacy: never send to outside models (OpenCode/Gemini builders, verifiers) or web search:
  the user's AlessandrOS data (`A:\Documents\AlessandrOS-data`: thoughts, reviews, mails, Tito logs, calendar contents),
  credentials and account details (Moodle, SOGo, Gmail, tokens), uni material (Moodle PDFs, notes on them),
  and the contents of Claude chat files (`~/.claude/projects`; describe structure only).
  Builders get code and synthetic test data only. Google preview models may train on prompts: assume all external providers might.
- Extras: frontend-chain yes (all UI work) · security-audit only when the user asks · code graph: none yet.

### Model table (volatile, update when models change)
| Model | Family | Best for | Weak at | Context / cost |
| :-- | :-- | :-- | :-- | :-- |
| `google/gemini-3-flash-preview` | Gemini | small/medium patches, verifier for non-Gemini builds | untested here on large refactors | large / cheap; answered in ~40 s elsewhere |
| `google/gemini-3.1-pro-preview` | Gemini | multi-file features, LARGE context | slower | large / paid tier |
| `opencode/deepseek-v4.1-flash-free` | DeepSeek | small patches, verifier for Gemini builds | untested here | free, shared quota |
| `opencode/big-pickle` | OpenCode | fallback builder | untested here | free, shared quota |
| `google/gemini-3.6-flash` | Gemini | — | hung silently in a previous field test | avoid until re-tested |
| Claude (session / subagent) | Claude | planning, briefs, risky areas, escalation, final review | cost (Pro allowance) | — |

Defaults: small patch → `opencode/deepseek-v4.1-flash-free`; multi-file → `google/gemini-3.1-pro-preview`;
LARGE context / diff review → `google/gemini-3.1-pro-preview`; verifier → a different family than the builder
(Gemini builder → DeepSeek or Claude subagent; DeepSeek builder → Gemini); risky areas → Claude builds or Claude verifies.
