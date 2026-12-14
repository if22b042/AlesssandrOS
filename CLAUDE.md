# AlessandrOS

Personal full-screen "OS" app (Electron + React + TypeScript) for one user. What to build lives in
`SPECIFICATION.md` (source of truth); `REQUIREMENTS.md` records how decisions were reached.
Phase planning board: https://claude.ai/artifact/7zubaFNKMmPzdShrZnJyTb (cards = work packages).
Phase 1 agent split (who builds / verifies each bundle): `planning/phase-1-agent-split.md`.
Scraping CIS (ECTS, absences) or any other uni site: follow `docs/cis-scrape.md` (user signs in, find the JSON behind the page, probe shapes not data, document the endpoint).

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
- Banned models: all `google/*` (Gemini) and `opencode/big-pickle` (user decision 2026-11-26); `opencode/flint-40b-free` (timed out), `opencode/tidepool-alpha-free` (unavailable), `opencode/nemotron-3.5-lightning-free` (wrong ISO week at year boundary, slow). Re-check with `opencode models` each session; no `--refresh` flag.
- Privacy: never send to outside models (OpenCode builders, verifiers) or web search:
  the user's AlessandrOS data (`A:\Documents\AlessandrOS-data`: thoughts, reviews, mails, Tito logs, calendar contents),
  credentials and account details (Moodle, SOGo, Gmail, tokens), uni material (Moodle PDFs, notes on them),
  and the contents of Claude chat files (`~/.claude/projects`; describe structure only).
  Builders get code and synthetic test data only. Free and stealth models may train on prompts: assume all external providers do.
- Extras: ponytail always (every coding task and every builder brief, not only UI: smallest complete change, name what was skipped) · frontend-chain yes (all UI work) · security-audit only when the user asks · code graph: none yet.

### Model table (volatile, update when models change)
Smoke test 2026-11-26: one TypeScript task (ISO week number + year-boundary note), `opencode run`, 150 s timeout.

| Model | Family | Best for | Weak at | Context / cost |
| :-- | :-- | :-- | :-- | :-- |
| `opencode/hy4-flash-free` | Tencent Hunyuan | default OpenCode builder: small/medium patches, pure logic | untested on large multi-file work | free, shared quota; correct in 6 s |
| `opencode/beam-free` | unknown (stealth) | second builder, OpenCode-side verifier | provenance unknown | free; correct in 9 s |
| `opencode/iceman-free` | unknown (stealth) | builder / verifier fallback | provenance unknown | free; correct in 16 s |
| `opencode/seaglass-alpha-free` | unknown (stealth, alpha) | fallback only | slow, alpha | free; correct in 48 s |
| `opencode/deepseek-v4.1-flash-free` | DeepSeek | small patches | free quota exhausted on test day | free, shared quota |
| `opencode/mimo-v2.6-flash-free` | Xiaomi MiMo | small patches | free quota exhausted on test day | free, shared quota |
| `opencode/nemotron-3.5-super-vl-free` | NVIDIA | vision checks | free quota exhausted on test day | free, shared quota |
| Claude Opus 5.5 (session) | Claude | planning, contracts, briefs, risky-area audits | Pro allowance cost | top tier, use sparingly |
| Claude Sonnet 5.5 (subagent) | Claude | risky-area builds, UI builds with skills (frontend-chain), prompt design | cost | mid tier, main Claude builder |
| Claude Haiku 5.5 (subagent) | Claude | verifying OpenCode builds, test review, small fixes | complex design | small tier, cheap |

Defaults: small patch / pure logic → `hy4-flash-free`; second opinion or parallel builder → `beam-free`;
UI and anything needing skills → Sonnet subagent (OpenCode models cannot load skills);
risky areas → Sonnet builds, Opus audits; verifier → other family (OpenCode build → Haiku/Sonnet; Claude build → hy4/beam).
All free OpenCode models share daily quotas: if several fail at once, stop and report.
