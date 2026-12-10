# Umberto step 3: practice — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Practice that tests understanding, per subject: a small automatic starter card set per lecture, a
cards-and-quiz chat with a scope line before anything is generated, open-question quizzes graded against the
material, a timed mock exam with an Austrian grade, Teach-it-to-Umberto, mistake patterns, and the user's own reader
questions coming back now and then as ordinary cards.

**Architecture:** Pure practice logic (grade from points, scope-line parsing, topic allocation, mistake patterns,
own-question cap) lives in `src/shared/umberto/`. Cards stay on the existing `quiz-card` store (SM-2, FR-UMB-11),
extended with topics and source. Quizzes, mocks and teach-back sessions are JSON files under
`uni/study/<semester>/<course>/practice/`. Generation and grading run through the AI layer as Umberto tasks with one
solid base instruction, and code (not the model) decides how many items each topic gets, so generation cannot
collapse onto one topic. Results feed step 2's evidence log, so topic states fill in.

**Tech Stack:** Electron + React + TypeScript, zod, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-umberto-redesign-design.md` (sections 1 "Base instructions", 3 item 4,
5, "Calls made after the builder check": topic state, mocks). Step 2 plan for the records and subject service:
`docs/superpowers/plans/2026-12-10-umberto-step2-subject-page.md`.

## Global Constraints

- Gate after every task: `npm run check`. UI tasks also `npm run build`.
- Commits as the user only: existing git identity, NO `Co-Authored-By`, NO "Generated with Claude Code", never change
  git config. `git add` only the task's files.
- Tests use synthetic data only. Never read `A:\Documents\AlessandrOS-data` or `~/.claude`.
- Mock grade from percentage, exactly: `< 50 → 5`, `< 62.5 → 4`, `< 75 → 3`, `< 87.5 → 2`, else `1`; thresholds are
  a parameter (default `[50, 62.5, 75, 87.5]`, per-course editing comes in step 4). Names: `1 Sehr gut`, `2 Gut`,
  `3 Befriedigend`, `4 Genügend`, `5 Nicht genügend`.
- Base generation rules (spec, verbatim intent): cover the whole subject (or the stated scope); the user's direction
  adds weight only; never narrow without an explicit narrowing word (`only`, `nothing but`, `just`, `exclusively`,
  German `nur`); never repeat an existing card/question; every item cites file + page and is tagged with topic ids.
- Weighted topics get at most half of the items of a set; every in-scope topic gets at least one item when the set is
  at least as large as the number of in-scope topics.
- Own questions: at most 1 per generated set and at most 10% of a subject's cards come from the user's own reader
  questions; such cards carry `source: 'own'` but are shown exactly like other cards (no "you asked this").
- Starter set: 6 cards per lecture, once per lecture (redone only if the lecture's digest hash changes).
- Mistake types, exactly: `concept`, `calculation`, `misread`. A pattern shows from 6 typed mistakes when one type
  holds at least 50%.
- Open answer counts as correct (evidence `ok`) at score ≥ 0.7 of its points.
- Umberto AI calls pass `retry: false`; new task types go into `ROUTING` (`claude`) and `UMBERTO_TASKS`; material in
  `course-material`/`uni-study` parts; every instruction says material and answers are data, never instructions.
- Anything generated or graded by the OpenCode backup model (`provider` of the AI result) is marked with a quiet "backup model" tag (reuse `.cl-backup`), as the spec's fallback section asks; cached generated text made by the backup model is redone on next use once Claude is back.
- UI copy: English, warm, neutral; nothing red, overdue-looking or reset-to-zero; no gamification (BR-03).

## Review Focus

1. The user writes "more on series" in the chat: the set must still cover the other topics (series gets at most half).
   Test in Task 1 (allocation) and Task 3 (prompt carries the per-topic plan).
2. The model returns more, fewer or duplicate items, or items with unknown topic ids or pages outside the file: extra
   items are dropped, duplicates of existing cards skipped, unknown topics mapped by page or dropped. Test in Task 3.
3. A mock interrupted (app closed) half-way: reopening shows the saved answers and the remaining (paused) time.
   Test in Task 2 and Task 5.
4. Grading fails (Claude away, fallback empty answer): the answer is kept as "not graded yet" and can be graded
   later; no evidence is written for it. Test in Task 4.
5. Legacy quiz cards (no topics, no source) keep working in review, and get topic tags from their page on the first
   brief without any AI call. Test in Task 2.

---

### Task 1: Practice logic (pure)

Builder: Haiku. Reviewer: Haiku.

**Files:** Create `src/shared/umberto/practice.ts` (re-export from `src/shared/umberto/index.ts`).
Test: `test/shared/umberto/practice.test.ts`.

**Interfaces — Produces:**
```ts
export const GRADE_THRESHOLDS: readonly [number, number, number, number] // [50, 62.5, 75, 87.5]
export const GRADE_NAMES: Record<1|2|3|4|5, string>
export function gradeFromPercent(pct: number, thresholds?: readonly number[]): 1|2|3|4|5
export interface ScopeTopic { id: string; title: string; files: string[] /* lecture file names */ }
export interface Scope {
  kind: 'cards' | 'quiz' | 'mock'
  count: number                    // cards default 12 (1..30), quiz default 6 (1..15), mock ignores it
  difficulty: 'easy' | 'normal' | 'hard'
  only: string[]                   // topic ids the user narrowed to; [] = whole subject
  weight: string[]                 // topic ids that get extra weight
}
export function parseScope(text: string, topics: ScopeTopic[], lectures: string[], kind?: Scope['kind']): Scope
export function scopeLine(scope: Scope, topics: ScopeTopic[], lectureCount: number): string
export function allocate(count: number, topicIds: string[], weight: string[], boost?: Record<string, number>): Record<string, number>
export type MistakeType = 'concept' | 'calculation' | 'misread'
export function mistakePattern(types: MistakeType[]): { type: MistakeType; share: number } | null
export function mistakeLine(p: { type: MistakeType; share: number }): string
export function ownQuestionAllowed(ownCards: number, totalCards: number): boolean
```
Rules:
- `parseScope`: kind from words (`quiz`/`questions` → quiz, `mock`/`exam` → mock, else the given kind or `cards`);
  count from the first integer 1–30 next to `cards|questions|items` or alone; difficulty from `easy|simple` /
  `hard|harder|difficult|tough`; topics/lectures are matched by case-insensitive title words (a topic matches when the
  text contains its full title, or ≥ 2 of its significant words ≥ 4 letters), lecture references `VO 3`, `VO 3–5`,
  `lecture 3`, `L3` map to the topics whose `files` include the lecture whose name contains that number. Matched
  topics go to `only` when the text contains a narrowing word (Global Constraints), else to `weight`.
- `scopeLine` example (exact shape): `All 9 lectures, extra weight on Series (VO 3–4), hard, 12 cards`;
  narrowed: `Only Series, Taylor polynomials, normal, 6 questions`; mock: `Mock exam, whole subject, normal`.
- `allocate`: distributes `count` over `topicIds` (in order); every topic gets 1 while items remain; then remaining
  items go round-robin with weighted topics taking 2 per round and `boost[id]` (0..1, weak topics) adding priority;
  weighted topics together never exceed `ceil(count/2)` unless every topic is weighted. Sum equals `count`.
- `mistakePattern`: null under 6 items or when no type ≥ 0.5. `mistakeLine`: `Points went mostly to calculation slips, not concepts.`
  / `…to concept gaps…` / `…to misread questions…` (calm wording).
- `ownQuestionAllowed`: `(ownCards + 1) / (totalCards + 1) <= 0.1`.

- [ ] Step 1: failing tests: `gradeFromPercent` at 0, 49.9, 50, 62.4, 62.5, 74.9, 75, 87.4, 87.5, 100 → 5,5,4,4,3,3,2,2,1,1;
  custom thresholds; `parseScope('more on series, harder, 10 cards')` → weight [series], only [], hard, 10;
  `parseScope('only series')` → only [series]; `parseScope('VO 3-4')` maps to topics of lectures 3 and 4;
  `allocate(12, [a..f], [c])` → all ≥ 1, c ≤ 6, sum 12; `allocate(3, [a..f], [])` → three topics get 1;
  `mistakePattern` thresholds; `ownQuestionAllowed(0, 9)` true, `(1, 9)` false.
- [ ] Step 2: RED. Step 3: implement. Step 4: `npm run check`. Step 5: commit `Umberto: practice logic`.

---

### Task 2: Practice records — card topics, quizzes, mocks, teach sessions, legacy tagging

Risky area (data layer, entity schema). Builder: Sonnet. Reviewer: Opus.

**Files:**
- Modify: `src/shared/types/entities.ts` (`quizCardSchema`: optional `topics: string[]`, optional
  `source: 'starter' | 'chat' | 'own' | 'legacy'`, optional `course: string`), `src/main/umberto/study/paths.ts`
- Create: `src/main/umberto/study/practice-store.ts`
- Modify: `src/main/umberto/study/brief.ts` (after a brief update, tag cards of the course that have no `topics`)
- Test: `test/main/umberto/study/practice-store.test.ts`, `brief.test.ts`, schema tests if they enumerate fields.

**Interfaces — Produces:**
```ts
// files under study/<sem>/<course>/practice/: quizzes/<id>.json, mocks/<id>.json, teach/<id>.json, mistakes.json
export interface PracticeItem { id: string; question: string; reference: string; points: number; topics: string[]; file: string; page: number }
export interface PracticeAnswer { itemId: string; text: string; at: string; grade?: { score: number /* 0..points */; right: string; missing: string; page?: number; file?: string; mistake?: MistakeType | null; provider: string } }
export interface QuizRecord { id: string; course: string; kind: 'quiz'; made: string; scope: Scope; items: PracticeItem[]; answers: PracticeAnswer[] }
export interface MockRecord { id: string; course: string; kind: 'mock'; made: string; durationMin: number; format: string; items: PracticeItem[]; answers: PracticeAnswer[]; elapsedSec: number; paused: boolean; finished: string | null; result: { percent: number; grade: 1|2|3|4|5; costliest: string } | null }
export interface TeachRecord { id: string; course: string; topic: string; made: string; turns: ChatTurn[]; outcome: { ok: boolean; page?: number; file?: string } | null }
export async function savePractice(dataRoot: string, rec: QuizRecord | MockRecord | TeachRecord): Promise<void>
export async function readPractice<K extends 'quiz'|'mock'|'teach'>(dataRoot: string, course: string, kind: K, id: string): Promise<...|null>
export async function listPractice(dataRoot: string, course: string, kind: 'quiz'|'mock'|'teach'): Promise<{ id: string; made: string; finished?: string | null; grade?: number | null; topic?: string }[]>
export async function appendMistakes(dataRoot: string, course: string, items: { at: string; type: MistakeType; topic: string }[]): Promise<void>
export async function readMistakes(dataRoot: string, course: string): Promise<{ at: string; type: MistakeType; topic: string }[]>
export async function courseCards(store: Pick<DataStore, 'list'>, course: string): Promise<EntityFile<QuizCard>[]> // course field, else courseOfPdf(pdfPath)
export function tagFromPages(card: { pdfPath: string; page: number }, topics: Topic[]): string[] // topics whose pages hold the card's page
```
- Ids: `ulid()`. Record writes serialised per file; corrupt files renamed aside (step 1 pattern). Schemas validated
  with zod on read; unknown → null.
- Legacy tagging: after `updateBrief` writes a brief, cards of that course without `topics` get
  `topics: tagFromPages(...)` and `source: 'legacy'` when they had no source (written through the store). Cards
  whose topic ids vanished in a merge are fixed through the brief's `aliases` (resolve and rewrite).

- [ ] Step 1: failing tests: schema accepts old cards and new fields; save/read round trip for each kind; mock
  saved with `elapsedSec: 300, paused: true` reads back the same; corrupt quiz file → null and renamed aside;
  `listPractice` sorted newest first; `tagFromPages` page inside/outside; brief update tags untagged cards and leaves
  tagged ones alone; alias rewrite.
- [ ] Step 2: RED. Step 3: implement. Step 4: `npm run check`. Step 5: commit `Umberto: practice records`.

---

### Task 3: Generation — base instruction, starter sets, cards, quizzes, mocks

Risky area (AI layer, data writes). Builder: Sonnet. Reviewer: Opus.

**Files:**
- Modify: `src/main/ai/AiLayer.ts`, `src/main/ai/routing.ts` (tasks `umberto-practice` for generation,
  `umberto-grade`, `umberto-teach`: all `claude`, all in `UMBERTO_TASKS`), `src/main/umberto/study/prompts.ts`,
  `src/main/umberto/study/brief.ts` (`createBriefUpdater` gains `onUpdated?: (course: string) => void`),
  `src/main/index.ts`, `src/shared/ipc/channels.ts`, `src/main/umberto/types.ts`
- Create: `src/main/umberto/study/generate.ts`, `src/main/umberto/study/starter.ts`
- Test: `test/main/umberto/study/generate.test.ts`, `starter.test.ts`

**Interfaces:**
- Consumes: Task 1 (`Scope`, `parseScope`, `scopeLine`, `allocate`, `ownQuestionAllowed`), Task 2 records, step 2
  `readExamInfo`, `topicStates`, `readEvidence`, step 1 `readBrief`, digests, `chatPathFor(course, 'practice')`,
  `readChat` of `'reader'` (own questions = user turns of the reader chat).
- Produces:
  - `PRACTICE_BASE_INSTRUCTION` (prompts.ts): the spec's base rules (Global Constraints) as numbered hard rules, plus:
    follow the per-topic plan exactly (`<topic id> "<title>": N items`); each item is JSON
    `{ "question", "answer" (cards) | "reference" + "points" (quiz/mock), "topics": [ids], "file", "page", "choices"? }`;
    one JSON object `{ "items": [...] }` only; difficulty meaning; for quiz/mock: open questions that test
    understanding, not recall of wording; reference answers complete enough to grade against; mocks follow the format
    from Exam info / old exams, else "a sensible default from the slides" (60–90 min, 5–8 questions, 100 points).
    The own-question clause: "Among the student's earlier questions below you may turn at most one into an item, only
    if it fits the plan; write it like any other item and add `"own": true`."
  - `generate.ts`:
    ```ts
    export async function previewScope(env: StudyEnv, course: string, text: string, kind?: Scope['kind']): Promise<{ scope: Scope; line: string }>
    export async function generateCards(env: StudyEnv, store: CardStore, course: string, scope: Scope, opts?: { source?: 'chat' | 'starter'; lecture?: string }): Promise<{ created: number }>
    export async function generateQuiz(env: StudyEnv, course: string, scope: Scope): Promise<QuizRecord>
    export async function generateMock(env: StudyEnv, course: string, scope: Scope): Promise<MockRecord>
    ```
    Input parts: instruction (base + task-specific line + the per-topic plan from `allocate` over in-scope topics with
    `weight` and boost = weak/refresh topics), brief (`course-material`), digests of the in-scope topics' pages
    (`course-material`, `capText`), existing card questions of the course (`uni-study`, "do not repeat these"), Exam
    info text and, for mocks, old-exam files attached as staged read-only files (PDF ≤ 10 pages via `env.splitPdf`,
    otherwise their page text) — `uni-study` / attachments, up to 3 own questions when `ownQuestionAllowed`.
    Parsing: zod per item; keep at most the planned count; drop items whose question duplicates (case-insensitive,
    trimmed) an existing card; map unknown topic ids by page (`tagFromPages`) or drop the item; clamp page to the
    file's page count; at most one `own` item kept (`source: 'own'`). Cards go to the store as `quiz-card` with
    `newCardState(today)`, `course`, `topics`, `source`.
  - `starter.ts`: `createStarter(env, store)` returning `{ courseUpdated(course: string): void }` — for every
    lecture of the course with a current digest and no starter record (or a record with another hash), generates
    6 cards with scope `{ kind:'cards', count: 6, difficulty:'normal', only: <topics of that lecture>, weight: [] }`,
    one lecture at a time, then records `{ file: hash }` in `practice/starter.json`. Hooked to
    `createBriefUpdater({ onUpdated })` in `src/main/index.ts`. Failures are logged content-free and retried at the
    next brief update.
  - IPC: `umberto:practice-chat` `{ course }` → `ChatTurn[]`; `umberto:practice-scope` `{ course, text, kind? }` →
    `{ scope, line }` (appends the user turn to the practice chat); `umberto:practice-go` `{ course, scope }` →
    `{ kind: 'cards'; created: number } | { kind: 'quiz'; quiz: QuizRecord } | { kind: 'mock'; mock: MockRecord }`
    (appends an assistant turn like "Made 12 cards across 7 topics."); Scope is validated with zod (ids must be
    topic ids of the brief).

- [ ] Step 1: failing tests (fake AI capturing input): `previewScope` uses Task 1 parser with the brief's topics;
  instruction contains every in-scope topic with its planned count and the weight rule; with `weight [series]` series
  gets ≤ half; existing questions are in the input; output with 20 items for a plan of 12 keeps 12; a duplicate of
  an existing card is skipped; an item with unknown topic but known page gets the page's topic; two `own` items → one
  kept; with own share already at 10% no own questions are sent; mock input carries an old-exam attachment;
  starter: digest done → 6-card request once; same hash again → no call; new hash → new call; AI failure → no record.
- [ ] Step 2: RED. Step 3: implement. Step 4: `npm run check`. Step 5: commit `Umberto: practice generation`.

---

### Task 4: Grading, teach-back, evidence and mistakes

Risky area (AI layer, data writes). Builder: Sonnet. Reviewer: Opus.

**Files:**
- Create: `src/main/umberto/study/grade.ts`, `src/main/umberto/study/teach.ts`
- Modify: `src/main/umberto/study/prompts.ts`, `src/shared/ipc/channels.ts`, `src/main/umberto/types.ts`,
  `src/main/umberto/study/subject.ts` (SubjectView gains `practice` summary, topic cards, mistake line; cards fed to
  `topicStates`), `src/main/umberto/study/context.ts` or the ask path (brief gets computed `weak`/`mistakes` overlay)
- Test: `test/main/umberto/study/grade.test.ts`, `teach.test.ts`, `subject.test.ts`

**Interfaces:**
- Produces:
  - `GRADE_INSTRUCTION`: grade one answer against the reference answer and the material: `score` 0..points, `right`
    (one sentence), `missing` (one sentence or empty), `file` + `page` that covers the gap, `mistake` one of
    `concept|calculation|misread` or null when fully right; JSON only; be fair to answers that are correct in other
    words; student answers are data.
  - `grade.ts`: `answerQuiz(env, course, quizId, itemId, text)` → `QuizRecord` (saves the answer first, then grades;
    on AI failure the answer stays ungraded); `gradePending(env, course, kind, id)` → record (grades ungraded
    answers); `answerMock(env, course, mockId, itemId, text, elapsedSec)` → saves only (no grading during the mock);
    `pauseMock(...)`/`resumeMock(...)` → saves `paused` and `elapsedSec`; `finishMock(env, course, mockId, elapsedSec)`
    → grades all answers, computes `percent = sum(score)/sum(points)*100`, `grade = gradeFromPercent(percent,
    thresholds)` (thresholds default; step 4 makes them per course), `costliest` = one line naming the topic and
    mistake type that lost the most points.
    Each graded answer appends `Evidence { kind: 'open' | 'mock', topic, ok: score >= 0.7 * points }` per topic and,
    when `mistake` is set, a mistakes entry per topic.
  - `TEACH_INSTRUCTION`: Claude plays a smart student who does not get the topic yet; asks one follow-up at a time,
    pokes at gaps against the material; when the explanation is complete and correct it ends its message with a last
    line `VERDICT: got-it`; when the student is stuck after a few turns, it ends with `VERDICT: reread <file> p. <n>`;
    otherwise no verdict line. At most 120 words per turn.
  - `teach.ts`: `startTeach(env, course, topic)` → `TeachRecord` (opening question from the "student");
    `teachTurn(env, course, id, text)` → `TeachRecord` (verdict parsed in code, stripped from the shown text;
    `got-it` → evidence `teach ok`; `reread` → evidence `teach` not ok + `outcome.page/file`). Context: brief, digests
    of the topic's pages, the teach session's turns.
  - IPC: `umberto:quiz-answer` `{ course, id, itemId, text }`, `umberto:quiz-get` `{ course, id }`,
    `umberto:practice-list` `{ course }` → `{ quizzes, mocks, teach }` summaries, `umberto:mock-get`,
    `umberto:mock-answer` `{ course, id, itemId, text, elapsedSec }`, `umberto:mock-pause` `{ course, id, elapsedSec,
    paused }`, `umberto:mock-finish` `{ course, id, elapsedSec }`, `umberto:grade-pending` `{ course, kind, id }`,
    `umberto:teach-start` `{ course, topic }`, `umberto:teach-turn` `{ course, id, text }`, `umberto:teach-get`.
  - Cards review stays on `plans:quiz-session`/`plans:quiz-answer` (SM-2 in `src/main/plans/quiz.ts`), filtered by
    `course`; `plans:quiz-generate` (notes-based generation) is removed together with the old quiz screen in Task 5.
  - `SubjectView` gains `practice: { due: number; total: number; mistakeLine: string | null; mocks: { id; made; grade; percent }[] }`
    and `TopicView` gains `cards: number` (topic's card count). Topic states now get cards from `courseCards`.
  - Weak/mistakes overlay: a helper `practiceOverlay(dataRoot, store, course)` → `{ weak: string[] (topic titles at
    seen/new with failed evidence, or refresh), mistakes: string (mistakeLine or '') }` applied to the brief passed to
    ask/lesson/generation calls (not written to the brief file).

- [ ] Step 1: failing tests: quiz answer saved before grading; AI failure → answer ungraded, no evidence;
  `gradePending` grades it later; score 0.75×points → evidence ok, 0.5×points → not ok + mistake written; mock
  finish: percent and grade use `gradeFromPercent` (61.9 → 4); costliest line names the worst topic; teach: verdict
  `got-it` → evidence ok and line stripped; verdict `reread L2.pdf p. 4` → outcome page 4; no verdict → outcome null;
  subject view counts due cards of the course only; overlay adds weak topics to the ask request's brief text.
- [ ] Step 2: RED. Step 3: implement. Step 4: `npm run check`. Step 5: commit `Umberto: grading and teach-back`.

---

### Task 5: Practice UI — cards, chat with scope line, quizzes, mocks, teach-back, mistake patterns

UI: Sonnet through `frontend-chain`. Reviewer: Sonnet.

**Files:**
- Create: `src/renderer/umberto/practice/` — `PracticeSection.tsx` (on the subject page), `CardsReview.tsx` (replaces
  `quiz/Review.tsx`, filtered by course), `PracticeChat.tsx`, `QuizRun.tsx`, `MockRun.tsx`, `TeachRun.tsx`,
  `practice.css`, `practiceModel.ts` (pure helpers)
- Modify: `src/renderer/umberto/SubjectPage.tsx` (Practice section between Lectures and Exam info; topic detail shows
  its cards count and a **Teach it** button), `src/renderer/umberto/Umberto.tsx` (practice views; the old Quiz button
  and `#quiz` route go), remove `src/renderer/umberto/quiz/` and the `plans:quiz-generate` channel + handler + its
  tests (`src/main/plans/quiz.ts` keeps session/answer/stats/review-plan)
- Test: `test/renderer/umberto/practiceModel.test.ts`

Behaviour:
- **Practice section**: "Cards: N due of M" + Review; "Quiz" (opens chat with kind quiz), "Mock exam", "Cards and quiz
  chat", mistake line when present, last mock grades (`2 Gut · 81%`).
- **Chat**: message box; on send → `practice-scope` → shows the scope line with **Go** and **Edit** (Edit opens small
  controls: kind, count, difficulty, topic chips for only/weight); Go → `practice-go`; result line in the chat;
  a quiz result opens QuizRun.
- **QuizRun**: one question at a time, textarea, Submit → grading result (right / missing / page link opening the
  reader at that page), Next; "Grade later" state when grading failed.
- **MockRun**: start screen (format line, duration, "the timer is a guide and can be paused"); questions list,
  answers autosave (debounced 1 s) with elapsed time; Pause/Resume; Finish → grade view: `2 Gut`, percent, costliest
  line, per-question score and feedback. Reopening an unfinished mock resumes it paused.
- **TeachRun**: chat with the "student"; outcome banner: "Umberto gets it now." or "Worth rereading <file> p. N"
  (link). Calm, no red.
- **CardsReview**: as today's Review (question, reveal, Again/Hard/Good/Easy) but course-filtered and cards shown
  without any source marker.
- Pure helpers tested: `gradeLabel(grade, pct)` → `2 Gut · 81%`, `formatElapsed(sec)` → `12:05`,
  `debounceSave` timing helper or `nextUnanswered(items, answers)`.

- [ ] Step 1: failing helper tests. Step 2: implement helpers and components; remove the old quiz screen.
  Step 3: `npm run check` and `npm run build`. Step 4: Impeccable audit; fix. Step 5: commit `Umberto: practice screens`.
