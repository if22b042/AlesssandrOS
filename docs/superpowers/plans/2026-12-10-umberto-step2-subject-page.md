# Umberto step 2: subject page — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Umberto opens on a subject page: a subject switcher with each subject's upcoming exams, the subject's topics
from the brief with their state (seen → can explain → exam-ready), each topic expanding into an exact Claude summary
with page links into the reader, an Exam info box, the one-page sheet, and the files tucked away at the bottom.

**Architecture:** Pure topic-state rules live in `src/shared/umberto/` (thresholds in one place). The main side adds
small data stores under `uni/study/<semester>/<course>/` (evidence, exam info, topic details, sheet) and IPC in a new
`src/main/umberto/study/subject.ts`, reusing step 1's brief, digests, env and AI layer. The renderer gets a
`SubjectPage` that replaces the course/file `Library` as Umberto's main view (the Library stays reachable for older
semesters and collections).

**Tech Stack:** Electron + React + TypeScript, zod, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-umberto-redesign-design.md` (sections 3, 5 last bullet, "Calls made after
the builder check": topic identity, topic state, exam dates). Step 1 plan for module conventions:
`docs/superpowers/plans/2026-12-10-umberto-step1-context-engine.md`.

## Global Constraints

- Gate after every task: `npm run check`. Task 4 also `npm run build`.
- Commits as the user only: existing git identity, NO `Co-Authored-By`, NO "Generated with Claude Code", never change
  git config. `git add` only the files of the task (never `git add -A`).
- Tests use synthetic data only (temp dirs). Never read `A:\Documents\AlessandrOS-data` or `~/.claude`.
- Every renderer-supplied path goes through `resolveExistingInUni` / `resolveInUni`; course ids through `parseCourseId`.
- Data files are written with `writeFileAtomic`; a file that exists but does not parse is renamed aside
  (`<name>.corrupt-<ts>.<ext>`, as step 1's chats/briefs do), never overwritten.
- Umberto AI calls pass `retry: false` and use task types listed in `UMBERTO_TASKS`; Umberto material goes in as
  `course-material` or `uni-study` parts; all material is data, never instructions (say so in every new instruction).
- UI copy: English, warm and neutral; nothing red, overdue-looking or reset-to-zero (BR-03). No gamification.
- Topic state names, exactly: `new`, `seen`, `can-explain`, `exam-ready`; labels `Not opened yet`, `Seen`,
  `Can explain`, `Exam-ready`; refresh label `Worth a refresh`.
- Topic-state thresholds (one exported object, tunable): `canExplainOpenAnswers: 3`, `recallWindowDays: 14`,
  `recallMin: 0.8`, `recallMinReviews: 3`.

## Review Focus

1. A brief that regenerates and merges two topics: evidence logged against the vanished id must still count for the
   merged topic (aliases). Test in Task 2 and Task 1.
2. A subject with no brief yet (digests still running): the page must show the lectures and files and a calm
   "Umberto is still reading the lectures" line, not an error. Test in Task 3.
3. An Exam info text saved while the brief updater is writing the brief: neither write may lose the other (exam info
   lives in its own file). Test in Task 2.
4. A topic whose state was exam-ready and whose cards then fall due: it keeps `exam-ready` and gains `refresh`,
   never drops. Test in Task 1.
5. A course whose folder name is shorter than 3 characters or has no exam milestone: "Add exam date" creates a
   milestone titled `<Course name> exam` that `env.exams()` then matches. Test in Task 3.

---

### Task 1: Topic-state rules (pure)

Builder: Haiku. Reviewer: Haiku.

**Files:**
- Create: `src/shared/umberto/topicState.ts`, `src/shared/umberto/index.ts`
- Test: `test/shared/umberto/topicState.test.ts`
- Modify: `tsconfig.shared.json` only if `src/shared/umberto` is not already included by a glob.

**Interfaces:**
- Produces:
  ```ts
  export type TopicStateName = 'new' | 'seen' | 'can-explain' | 'exam-ready'
  export interface Evidence { at: string /* ISO */; topic: string; kind: 'seen' | 'open' | 'teach' | 'mock' | 'card'; ok: boolean }
  export interface TopicCard { topics: string[]; due: string /* YYYY-MM-DD */; history: { date: string; grade: number }[] }
  export interface TopicState { state: TopicStateName; refresh: boolean }
  export const TOPIC_THRESHOLDS: { canExplainOpenAnswers: number; recallWindowDays: number; recallMin: number; recallMinReviews: number }
  export const TOPIC_STATE_LABELS: Record<TopicStateName, string>
  export function resolveTopic(id: string, aliases: Record<string, string>): string // follows alias chains, stops on cycles
  export function topicStates(topicIds: string[], evidence: Evidence[], cards: TopicCard[], today: string, aliases?: Record<string, string>, t?: typeof TOPIC_THRESHOLDS): Record<string, TopicState>
  ```

Rules (spec "Topic state", plus planner rulings in the ledger):
- `seen`: any evidence (any kind, ok or not) or any card review for the topic.
- `can-explain`: an `ok` `teach` item, or at least 3 `ok` items of kind `open` or `mock`.
- `exam-ready`: `can-explain` reached, and at some review date D, the topic's card reviews in the 14 days ending at D
  number ≥ 3 with share of grade ≥ 3 at least 0.8. Evaluated at every review date, so it is reached once and kept.
- States never go down: the result is the highest state ever reached (`can-explain` is cumulative by nature).
- `refresh`: true when any card of the topic has `due < today`.
- Evidence and card topics go through `resolveTopic` first; ids not in `topicIds` are ignored.

- [ ] **Step 1: Write failing tests** `topicStates`: no evidence → `new`; one `seen` → `seen`; 2 ok open → `seen`;
  3 ok open (mix of open/mock) → `can-explain`; ok teach → `can-explain`; failed teach only → `seen`; can-explain +
  3 reviews in 14 days all grade 4 → `exam-ready`; same but 2 reviews → `can-explain`; exam-ready reviews 30 days ago
  and nothing since → still `exam-ready`; a card due yesterday → `refresh: true` and state unchanged; evidence on
  alias `t_old` with `aliases {t_old: t_new}` counts for `t_new`; alias cycle `{a: b, b: a}` terminates.
- [ ] **Step 2:** `npx vitest run test/shared/umberto` → FAIL.
- [ ] **Step 3:** Implement. Dates are `YYYY-MM-DD` strings; use `addDays`/`daysBetween` from `src/shared/plans/clock`.
- [ ] **Step 4:** Tests pass; `npm run check` passes.
- [ ] **Step 5:** Commit `Umberto: topic-state rules`.

---

### Task 2: Study records — topic aliases, evidence, seen pages, Exam info

Risky area (data-folder writes, brief). Builder: Sonnet. Reviewer: Opus.

**Files:**
- Modify: `src/main/umberto/study/brief.ts` (aliases; examInfo read from its own file), `src/main/umberto/study/paths.ts`
- Create: `src/main/umberto/study/records.ts`
- Modify: `src/shared/ipc/channels.ts`, `src/main/umberto/study/service.ts` (register the new handlers, or a new
  `registerRecords(deps)` called next to `registerStudy` in `src/main/index.ts`)
- Test: `test/main/umberto/study/records.test.ts`, extend `test/main/umberto/study/brief.test.ts`

**Interfaces:**
- Consumes: `Evidence` from Task 1 (`src/shared/umberto`), `checkUpload` from `src/main/umberto/service.ts`.
- Produces (paths relative to `uni/`, all under `studyDirFor(course)`):
  - `evidencePathFor(course) = study/<sem>/<course>/evidence.json` — `{ version: 1, items: Evidence[] }`
  - `seenPathFor(course) = study/<sem>/<course>/seen.json` — `{ version: 1, pages: Record<pdfRel, number[]> }`
  - `examInfoPathFor(course) = study/<sem>/<course>/exam-info.md` — frontmatter `{ updated, oldExam: string[] }`, body = text
  - `examFilesDirFor(course) = study/<sem>/<course>/exam-info/`
  - `records.ts`:
    ```ts
    export async function appendEvidence(dataRoot: string, course: string, items: Evidence[]): Promise<void>
    export async function readEvidence(dataRoot: string, course: string): Promise<Evidence[]>
    export async function markSeen(dataRoot: string, pdfRel: string, page: number): Promise<void>
    export async function readSeen(dataRoot: string, course: string): Promise<Record<string, number[]>>
    export interface ExamInfo { text: string; updated: string | null; files: { name: string; path: string; kind: FileKind; oldExam: boolean }[] }
    export async function readExamInfo(dataRoot: string, course: string): Promise<ExamInfo>
    export async function saveExamInfoText(dataRoot: string, course: string, text: string, now: () => Date): Promise<ExamInfo>
    export async function addExamFile(dataRoot: string, course: string, name: string, base64: string, now: () => Date): Promise<ExamInfo>
    export async function setOldExam(dataRoot: string, course: string, name: string, oldExam: boolean, now: () => Date): Promise<ExamInfo>
    export async function removeExamFile(dataRoot: string, course: string, name: string, now: () => Date): Promise<ExamInfo>
    ```
    Writes per course file are serialised with a per-path promise chain (same pattern as `editChat` in
    `study/service.ts`). Evidence keeps the last 5000 items. Seen pages are a sorted unique list per PDF.
  - `Brief` gains `aliases: Record<string, string>` (old id → id it merged into; parse defaults to `{}`).
    `applyTopicMap` additionally returns the merges: change its return to `{ topics: Topic[]; merged: Record<string, string> }`
    where every old id listed in some `from` that was not claimed maps to the id the item got; old ids that vanish
    without any `from` mention are not aliased. `updateBrief` merges these into the previous `aliases` and fills
    `brief.examInfo` from `exam-info.md` (text only) on every update.
  - IPC (add to `CHANNELS.umberto` and the channel map):
    `umberto:page-seen` `{ path, page }` → `void` (only PDFs; course from the path, like `pdfOf` in study/service.ts);
    `umberto:exam-info` `{ course }` → `ExamInfo`; `umberto:exam-info-save` `{ course, text (≤ 50 000) }` → `ExamInfo`;
    `umberto:exam-info-add` `{ course, name, base64 }` → `ExamInfo` (PDF, image or text only, ≤ 100 MB, via
    `checkUpload`, free name like `freeName` in service.ts); `umberto:exam-info-mark` `{ course, name, oldExam }` →
    `ExamInfo`; `umberto:exam-info-remove` `{ course, name }` → `ExamInfo` (name is a bare file name: reject any `/`,
    `\`, `..`). `ExamInfo` and its file type go in `src/main/umberto/types.ts` so the renderer imports them type-only.

- [ ] **Step 1: Failing tests** — `applyTopicMap` merge: old `[a, b]`, answer `[{ from: ['a','b'] }]` → topic id `a`,
  `merged { b: 'a' }`; `updateBrief` keeps old aliases and adds new ones; `parseBrief` of a step-1 brief without
  `aliases` → `aliases: {}`; `updateBrief` copies `exam-info.md` text into `examInfo`; `appendEvidence` twice in
  parallel keeps both items; corrupt `evidence.json` is renamed aside and a fresh one written; `markSeen` dedupes and
  sorts; `saveExamInfoText` while a brief update runs leaves both files intact; `addExamFile` with `../x.pdf` stores a
  safe name; `removeExamFile('..')` throws `UmbertoError`; `setOldExam` on a missing file throws.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npm run check` passes.
- [ ] **Step 5:** Commit `Umberto: study records (evidence, seen pages, exam info, topic aliases)`.

---

### Task 3: Subject service — overview, topic detail, sheet, add exam date

Risky area (AI layer task types, data writes). Builder: Sonnet. Reviewer: Opus.

**Files:**
- Modify: `src/main/ai/AiLayer.ts`, `src/main/ai/routing.ts` (task types `umberto-topic`, `umberto-sheet`: route
  `claude`, add to `UMBERTO_TASKS`), `src/main/umberto/study/env.ts` (exams with milestone id and title),
  `src/main/umberto/study/digest.ts` (`StudyEnv.exams` type), `src/main/umberto/study/prompts.ts`,
  `src/main/umberto/study/paths.ts`, `src/shared/ipc/channels.ts`, `src/main/umberto/types.ts`, `src/main/index.ts`
- Create: `src/main/umberto/study/subject.ts`
- Test: `test/main/umberto/study/subject.test.ts` (fake AI, temp data root, fake store), routing/gate tests if they
  enumerate tasks.

**Interfaces:**
- Consumes: Task 1 `topicStates`, `TOPIC_STATE_LABELS`; Task 2 `readEvidence`, `readSeen`, `readExamInfo`,
  `Brief.aliases`; step 1 `readBrief`, `digestStatus`, `parseDigest`, `capText`, `StudyEnv`, digest queue `pending()`.
- Produces (types in `src/main/umberto/types.ts`):
  ```ts
  export interface ExamView { milestoneId: string; title: string; date: string; daysLeft: number }
  export interface SubjectSummary { course: string; name: string; semester: string; exams: ExamView[] }
  export interface TopicView { id: string; title: string; summary: string; pages: { file: string; pages: number[] }[]; state: TopicStateName; refresh: boolean }
  export interface SubjectView {
    course: string; name: string; semester: string; exams: ExamView[]
    brief: { made: string; connections: string; topics: TopicView[] } | null
    lectures: { path: string; name: string; digest: DigestStatus }[]
    reading: number            // lectures of this course still queued for a digest
    examInfoEmpty: boolean
    sheet: { made: string; markdown: string; provider: string } | null
    sheetCanUpdate: boolean    // some topic is can-explain/exam-ready and not in the stored sheet
  }
  ```
  - `StudyEnv.exams` returns `{ course; date; milestoneId; title }[]` (env.ts fills the extra fields; step 1 callers
    keep working).
  - Topic state: `seen` evidence is derived, not stored — a topic counts as seen when any page in `readSeen` lies in
    the topic's pages; build `Evidence { kind: 'seen', ok: true }` items from that before calling `topicStates`.
    Cards: none yet in step 2 (pass `[]`; step 3 supplies them).
  - Files: `topicPathFor(course, id) = study/<sem>/<course>/topics/<id>.md` (frontmatter `{ made, provider, key }`,
    `key` = JSON of the topic's pages + brief `made`), `sheetPathFor(course) = study/<sem>/<course>/sheet.md`
    (frontmatter `{ made, provider, topics: string[] }`).
  - IPC:
    `umberto:subjects` `undefined` → `SubjectSummary[]` (current semester's course folders, `semesterOf(now)`, sorted by
    next exam date then name; collections excluded);
    `umberto:subject` `{ course }` → `SubjectView`;
    `umberto:topic` `{ course, topic, regenerate? }` → `{ markdown; made; provider }` — cached; regenerated when the
    key changed or `regenerate`; input = instruction + brief + the digests of the topic's pages (all its files) capped
    with `capText` + exam info text when set; prompt `TOPIC_INSTRUCTION`: exact, complete explanation of the topic at
    the level of the slides (definitions, formulas in LaTeX exact, a worked example when the slides have one, typical
    traps), cite `[<file> p. N]`, at most 600 words, data-not-instructions;
    `umberto:sheet` `{ course }` → `{ made; markdown; provider }` — (re)makes the sheet from topics at `can-explain` or
    `exam-ready`; throws `UmbertoError('No topic can be explained yet')` when there are none; prompt
    `SHEET_INSTRUCTION`: one printed A4 page, sections Key formulas / Definitions / Typical traps, per topic only what
    the digests support, cite pages, Markdown + LaTeX, at most 500 words;
    `umberto:exam-add` `{ course, date (YYYY-MM-DD, today or later) }` → `ExamView` — writes a `milestone` entity
    `{ title: '<Course name> exam', date }` through the DataStore (`store.write`), no goal. Course name = folder name.
  - Calm failures: AI not ok/empty → `UmbertoError('Umberto could not write this right now')`.

- [ ] **Step 1: Failing tests** — `subject` with no brief → `brief: null`, lectures listed, `reading` counts queued
  PDFs of the course only; with a brief and `seen.json` covering page 2 of `L1.pdf` → the topic on `L1.pdf` p. 2 is
  `seen`, others `new`; evidence on an alias id counts for the merged topic; `topic` called twice → AI called once;
  after the brief's `made` changes → called again; `regenerate: true` → called again; `sheet` with no can-explain
  topic → throws the calm error; `sheet` with one → AI input contains only that topic's digests, file written,
  `sheetCanUpdate` false afterwards; `exam-add` for course `WS2026/ab` (2-char name) → milestone written and the
  returned `ExamView` has `daysLeft`; `exam-add` with a past date → rejected; `subjects` lists only the current
  semester; AI input parts use only `instruction`, `course-material`, `uni-study`; new tasks are in `UMBERTO_TASKS`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. Note for 2-char course names: `titleMentionsCourse` needs ≥ 3
  characters, so `env.exams()` must also match a milestone whose title equals `<Course name> exam` exactly
  (case-insensitive).
- [ ] **Step 4:** `npm run check` passes.
- [ ] **Step 5:** Commit `Umberto: subject service (topics, topic detail, sheet, exam date)`.

---

### Task 4: Subject page UI

UI: Sonnet through the `frontend-chain` skill (Hallmark where new, Apple rules for motion, Impeccable audit, Ponytail).
Reviewer: Sonnet.

**Files:**
- Create: `src/renderer/umberto/SubjectPage.tsx`, `src/renderer/umberto/subject.css`, `src/renderer/umberto/FileList.tsx`
  (extracted from `Library.tsx`, used by both), `src/renderer/umberto/subjectModel.ts` (pure helpers)
- Modify: `src/renderer/umberto/Umberto.tsx`, `src/renderer/umberto/Library.tsx`, `src/renderer/umberto/Reader.tsx`
  (optional `startPage` prop; `umberto:page-seen` after a page stays shown 3 s), `src/renderer/umberto/hooks.ts`
- Test: `test/renderer/umberto/subjectModel.test.ts` (pure helpers), existing renderer tests still pass.

**Interfaces:**
- Consumes: Task 2 and Task 3 channels and types.
- Produces: `SubjectPage({ course, onOpenFile(file: UniFile, page?: number), onShowLibrary() })`.

Layout, top to bottom (spec section 3; steps 3–4 add practice, hours bar, grade position, review link later):
1. **Switcher**: current-semester subjects as a segmented control or tab row, each with its next exam
   (`12 Feb · 9 days`) or nothing; an "Older semesters and collections" link opens the existing Library view. The
   last chosen subject is remembered in `localStorage` (try/catch).
2. **Header**: subject name, next exam and countdown; when the subject has no upcoming exam: an "Add exam date" date
   input + button (`umberto:exam-add`). All upcoming exams of the subject are listed small under the header.
3. **Topics**: one row per topic in brief order: title (section-title style), one-line summary, state chip
   (`TOPIC_STATE_LABELS`, plus `Worth a refresh`, calm colours, never red). Clicking expands it in place: the exact
   detail from `umberto:topic` (Markdown rendered as text with paragraphs/lists; LaTeX left as written), its page links
   (`L1.pdf p. 3`) opening the reader at that page, a quiet "Regenerate" link. When `brief` is null: "Umberto is still
   reading the lectures (N left)." and the lecture list. `brief.connections` as a short paragraph above the topics.
4. **Lectures**: one row per PDF with its digest status in words (`Read`, `Being read`, `Text only for now`).
5. **Exam info**: textarea (saves on blur and after 1 s idle), drop zone / "Add file" for PDFs and images, file rows
   with an "Old exam" toggle and a remove action (confirm inline). Empty state: "Anything about the exam: format,
   duration, the prof's hints, old exams. Without it Umberto estimates from the slides only."
6. **One-page sheet**: rendered sheet with "Print" (`window.print()`, print CSS shows only the sheet) and
   "Update sheet" when `sheetCanUpdate`; empty state: "The sheet grows as topics reach Can explain."
7. **Files**: the extracted `FileList` for the course (add files, open externally, Moodle badges), compact.

- [ ] **Step 1:** Failing tests for pure helpers in `subjectModel.ts`: `examCountdown(date, today)` → `"today"`,
  `"tomorrow"`, `"9 days"`; `nextExam(exams)`; `stateChip(state, refresh)` → label + tone (`quiet|warm|good`, never
  `danger`); `digestWord(status)`.
- [ ] **Step 2:** Implement helpers, then the components. **Step 3:** `npm run check` and `npm run build` pass.
- [ ] **Step 4:** Impeccable audit pass (frontend-chain) on the new screens; fix findings.
- [ ] **Step 5:** Commit `Umberto: subject page`.
