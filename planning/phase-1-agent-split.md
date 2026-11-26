# Phase 1: agent split

Agreed 2026-11-26. Configuration (models, runner, gate) lives in `CLAUDE.md` → Agent Workflow; this file says
**who builds and who checks what** in phase 1. Milestones M1–M6 are in `SPECIFICATION.md` §19.1.

## Principles for this split
- **Contracts first.** B0 defines shared types, file formats, module interfaces and folder ownership. After B0,
  every bundle owns its own folders, so parallel builders never touch the same files.
- **Different family checks.** Every bundle is verified by a model from another family than its builder.
- **Claude where it matters.** Risky areas always have Claude building or auditing. UI that needs the design skills
  (frontend-chain, Hallmark, Impeccable) is built by a Claude model, because OpenCode models cannot load skills.
- **Opus sparingly.** Opus (planning session) writes briefs and audits only B0, B1, B2, B6.

## Bundles

| # | Bundle | Milestone | Builder | Verifier | Why |
|---|---|---|---|---|---|
| **B0** | Project scaffold + contracts: Electron/React/TS/Vite, `npm run check` (typecheck + lint + tests), shared entity types (block, goal, milestone, thought, …), IPC conventions, folder ownership map | M1 | Sonnet | Opus review | Every mistake here propagates |
| **B1** | Data core: Markdown + frontmatter read/write, atomic writes, index (SQLite), file watcher, rebuild | M1 | Sonnet | hy4 + Opus audit | Risky area; all data flows through it |
| **B2** | History & restore: auto git commits, per-file timeline + diff, restore file/folder/point in time, backups + rotation, `git fsck` | M1 | Sonnet | Opus adversarial tests | Restore must be extremely strong |
| **B3** | Shell: full-screen window, autostart, tray, escape hotkey, settings + home skeleton | M1 | hy4 | Haiku | Low-risk boilerplate |
| **B4** | Tito recorder: separate process, active window, idle, exclude list, daily files, device name | M2 | beam | Sonnet | Privacy-sensitive |
| **B5a** | Time engine (pure functions): recurrence, constraints, countdowns, ISO weeks, Europe/Vienna | M3 | hy4 | Haiku | Pure logic, heavily testable |
| **B5b** | Orazio calendar UI: views, drag-create, goals/colours/milestones, manual entry, recurring tasks, constraints layer | M3 | Sonnet + frontend-chain | beam + Impeccable audit | Needs design skills; starts after visual direction |
| **B6** | AI layer: provider interface, privacy gate, Ollama client, Claude CLI headless, queue + logging | M4 | Sonnet | Opus tries to leak private text | Most important rule in the app (BR-02) |
| **B7a** | Ritual logic: evidence → auto-done, missed-block detection, catch-up, consistency stats | M5 | hy4 | Haiku | Pure logic |
| **B7b** | Ritual prompts + screens: suggestions card, morning, evening, weekly recap, catch-up, celebrations, schedule feedback | M5 | Sonnet + frontend-chain | beam | Needs judgment, prompts and design |
| **B8a** | Command bar overlay + global hotkey | M6 | hy4 | Haiku | Low-risk UI shell |
| **B8b** | Free-text parsing prompt + test sentence set | M6 | Sonnet | Haiku | Makes parsing measurable |

## Order

```
B0 → B1 → ┬ B2  (history & restore)
          ├ B3  (shell)
          ├ B4  (Tito)
          ├ B5a (time engine)
          └ B6  (AI layer)
          → B5b (calendar UI, after visual direction)
          → B7a + B7b → B8a + B8b
```

Parallel bundles run in separate worktrees or disjoint folders (ownership map from B0).

## Each bundle
1. Opus writes the brief to `.briefs/<bundle>.md` (target files, acceptance criteria, gate, smallest-diff rule).
2. Builder implements. Retry budget: 2 builder attempts, then 1 Claude attempt.
3. Gate `npm run check` (+ `npm run build` for UI bundles).
4. Verifier (other family) gets only brief + diff; real regressions are patched and the gate re-run.
5. Commit on the milestone branch as the user (no Claude attribution); merge to `main` locally when the milestone is done.
