# AlessandrOS: Architecture

Electron + React + TypeScript (strict), built with `electron-vite`. Source of truth for what to build:
`SPECIFICATION.md`. This file is the map: who owns which folder, and how data moves.

## Process model

| Process | Code | Role |
|---|---|---|
| main | `src/main` | Node/Electron. Owns the data store, history, AI layer, shell (window, tray, hotkeys). |
| preload | `src/preload` | Sandboxed bridge. Exposes only `window.aos.invoke(channel, payload)`, typed from `src/shared/ipc`. Unknown channels are rejected. |
| renderer | `src/renderer` | React UI. `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. No Node access. |
| tito | `src/tito` | Separate Node child process recording screen time (FR-TIT-02). Own tsconfig, no Electron imports. Writes daily JSONL under the data folder. |

`src/shared` is imported by all four and has no runtime dependency on Electron or Node.

## Data flow

```
renderer  --window.aos.invoke-->  preload  --ipcRenderer.invoke-->  main (ipc handler of the owning module)
   main module --> DataStore --> Markdown + YAML frontmatter files in the data folder
                                  (index in %LOCALAPPDATA%, rebuildable; git history + backups via HistoryService)
```

- Everything the user creates is a plain Markdown file with frontmatter (BR-04). The index is a cache.
- Deletes move files to `_trash/` (BR-11). Every restore is a commit (FR-SYN-14).
- Private data (`PRIVATE_ENTITY_TYPES`) never reaches the `claude` provider except as a neutral local summary (BR-02),
  enforced by the `PrivacyGate`.

## Rule: entity shapes

**Only `src/shared/types` defines entity shapes (types and zod schemas). Other bundles import them, never redefine them.**
Changes to `src/shared/types` and `src/shared/ipc` go through the planner.

## IPC convention

- Channel names are `<module>:<action>` (`data:*`, `history:*`, `ai:*`, `shell:*`) and live in `src/shared/ipc/channels.ts`.
- `IpcContract` maps each channel to its request and response types. To add one: constant in `CHANNELS`,
  entry in `IpcContract`, handler registered with `handle()` from `src/main/ipc.ts` in the owning module.
- `src/shared/ipc` may `import type` the service interfaces in `src/main`; nothing else crosses the process boundary.

## Module map and ownership

```
src/
  shared/
    types/        B0 (planner-owned afterwards): entity types + zod schemas
    ipc/          B0: IPC channel names + request/response types
    time/         B5a: time engine (pure functions)
    rituals/      B7a: ritual logic (pure functions)
  main/
    index.ts      B0: app entry, wires modules (each bundle adds one line to registerModules)
    ipc.ts        B0: typed ipcMain.handle helper
    shell/        B3: window, tray, autostart, hotkeys, settings
    data/         B1: data store, index, watcher            (DataStore.ts = contract)
    history/      B2: git history, backups, restore         (HistoryService.ts = contract)
    ai/           B6: AI layer, providers, privacy gate     (AiLayer.ts = contract)
    ai/prompts/   B7b, B8b: prompt templates
  preload/        B0: typed bridge
  renderer/
    app/          B0: root component + router placeholder
    home/         B3
    orazio/       B5b
    rituals/      B7b
    command/      B8a
  tito/           B4: separate Node process             (TitoRecorder.ts = contract)
test/             mirrors src/ (unit tests, Vitest, node environment)
docs/ARCHITECTURE.md
```

A bundle edits only its own folders (plus the single registration line in `src/main/index.ts`).

## Quality gate

`npm run check` = `typecheck` (one tsconfig per project: main, preload, renderer, shared, tito, test) + `lint`
(ESLint flat config, zero warnings) + `test` (Vitest, run once). UI bundles also need `npm run build`.

## Recurring blocks (series and instances)

A block with `recurrence` is a **series**. Its occurrences are virtual: `concreteBlocks()` in `src/shared/rituals`
expands them with id `<seriesId>@<YYYY-MM-DD>`. When an occurrence needs its own state (done, skipped, moved,
edited), the calendar **materialises** it: a normal block with `seriesId` = the series id on that date, and the
date is added to the series' `exceptions` if it moves to another day. A materialised instance always replaces the
virtual occurrence of the same date. Every module that reasons about "what was planned" goes through
`concreteBlocks()` so they all agree.
