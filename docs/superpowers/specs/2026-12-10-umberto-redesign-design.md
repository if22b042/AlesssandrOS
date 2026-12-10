# Umberto redesign: from file store to study place

Date: 2026-12-10. Status: draft for approval. Replaces the current Umberto screens (`src/renderer/umberto/*`)
and extends FR-UMB-05..12; Moodle sign-in, sync, downloads and the watcher (FR-UMB-01..04, 08, 09) stay as they are.

## Why

Umberto today looks like a place to store files: semester tabs, a course list, a file table, a PDF reader with notes,
and a separate quiz screen. Alessandro wants it to be where he **truly understands** each subject and goes through it
in detail, and where he sees, across all his exams, **how much time each one deserves and which is toughest**.
It should be enjoyable to use, without gamification (BR-03: no streaks, no guilt).

## Goals

- A home screen that works as a study guide across all upcoming exams.
- A subject page organised by topics (from Claude's summary of the files), with files tucked away at the bottom.
- Reading the actual PDF with Claude beside it, and asking questions about the page or a selection with almost no effort.
- Practice that tests understanding: cards, open-question quizzes, mocks with a grade, teach-back.
- Claude always gets the right context: the material itself, what the student is weak at, and the conversation so far.

## Non-goals

- Gamification: XP, levels, badges, streaks, confetti.
- Sitting/session plans ("45 min: 10 min this, 15 min that").
- Handwritten / photo answers.
- A narrowed "day before" mode on the subject page (replaced by the review page below).
- A new-lecture digest notification.
- Using Tito for study time (Umberto counts it itself).
- Umberto editing the calendar on its own.

## Anti-goals (would be a failure even if it works)

- Generated cards or quizzes that collapse onto the one thing the user just mentioned. Direction adds weight; it never
  narrows the scope unless the user says so ("only …", "nothing but …").
- Revision that feels built around the user's own past answers (own questions come back only subtly, see below).
- Anything red, overdue-looking or reset-to-zero (BR-03).
- A file browser with AI bolted on: files are the smallest part of the page.

## Constraints

- Claude runs through the existing AI layer: Claude Code CLI headless on the user's Pro login (FR-AI-03, BR-12).
  Every heavy call costs Pro allowance; results are cached and redone only when the source changes.
- **Uni material goes to Claude** (user decision 2026-12-10; matches the spec: uni material is not on the private-data
  list, and quiz generation is already routed to Claude). The CLAUDE.md "never to outside models" rule is about
  dev-time builder models and is unchanged.
- The current provider is text in, text out, no tools, empty sandbox cwd. Anything that gives Claude file access is a
  risky-area change (AI layer); anything relying on Claude's own records in `~/.claude` is risky (BR-06) and avoided.
- Exams come from Orazio milestones (manual, CIS/SOGo import, exam detection); Umberto does not keep its own list.
- Study blocks in the calendar go through Orazio's study plan (FR-ORA-31), proposed and approved, never silent.
- UI work goes through the frontend-chain skill. English UI, warm neutral tone (NFR-USE-04).

## Approaches considered

- **A. Text prompt assembled every call** (extract PDF text + brief + notes + whole chat). Fits the current provider,
  but loses formulas and diagrams, and resends the whole chat every message.
- **B. Claude reads the PDFs itself** (copied folder, Read-only tool, one resumed Claude session per subject). Most
  faithful and lets Claude look across lectures, but opens file access, relies on `~/.claude` session records, and is
  the most expensive.
- **C. One-time visual digest per lecture, then cheap questions.** Picked, **with a depth control** (below) that lets the
  user push a question towards B when it matters.

## The design

### 1. Context engine (the core)

**Lecture digest.** When a PDF arrives or changes, Claude reads it once, visually, from a staged copy, and writes a
page-by-page digest into the data folder: page text, formulas exact in LaTeX, descriptions of diagrams and tables,
and the topics each page touches. Stored next to the course (e.g. `uni/<sem>/<course>/.umberto/<file>.digest.md`, path
is the builder's call). Redone only when the PDF's hash changes. Non-PDF files: listed, not digested.

**Subject brief.** One per subject, kept current by Umberto: topic list with the lectures/pages behind each topic, how
the lectures connect, exam date(s), Exam info contents, weak topics (from quizzes, mocks, teach-back, cards), and
mistake patterns. Updated after digests and after practice; small enough to send with every call.

**Conversation history.** Umberto stores each chat itself (per subject, per surface: reader, cards-and-quiz chat,
teach-back) in the data folder and sends the relevant part with each call. It never uses `--resume` or Claude's own
session records.

**Depth control.** A slider (or 3-step segmented control) in every Claude surface:

| Step | What Claude gets | Use |
|---|---|---|
| Quick | brief + digest of the current page(s) + recent chat | fast follow-ups |
| Normal (default) | brief + digests of the whole lecture, plus the actual page image when the question concerns a figure/formula | most questions |
| Deep | brief + digests of the whole subject + the actual PDF pages Claude needs (staged copy, read-only) | "explain how this connects", hard questions, generation |

Generation tasks (cards, quizzes, mocks, sheet, guide) default to Deep-for-digests (all digests of the subject) without
actual pages unless the slider says Deep. The step used is shown on each answer.

**Base instructions.** Every task has a solid fixed instruction block, versioned in code like the existing prompts.
For anything that generates: cover the whole subject (or the stated scope); the user's direction adds weight only;
never narrow without an explicit narrowing word; never repeat an existing card/question; every item cites file + page.
Before generating from the chat, Umberto shows a **scope line** ("All 9 lectures, extra weight on series (VO 3–4),
hard, 12 cards [Go] [Edit]") parsed from the request, so misunderstandings are caught before tokens are spent.

### 2. Home: study guide

- **Exam list ranked by toughness.** Per exam: date, toughness (easy / medium / hard), hours deserved vs hours done
  (bar), weak topics, and a one-line reason ("9 lectures, heavy proofs, mock 58%").
  Toughness and hours come from Claude using the digests, Exam info, practice results and grade position.
- **What I need on the final.** Per course: grade composition (e.g. midterm 40%, final 60%) and earlier results, each
  marked *known*, *my guess* or *not told yet*. Umberto shows the points needed for each grade; with guesses it marks
  the result as an estimate; with "not told yet" it shows a range, narrowed by mock results. A safe course gets fewer
  hours in the guide.
- **Plan in Orazio**: hands the guide (hours per exam, dates, weak topics) to Orazio's study-plan flow; Orazio
  proposes blocks, the user approves.
- **Continue** (last PDF + page), **Due today** (cards across subjects, one review), **Subjects** (current semester;
  older semesters on demand), sync status and Sync now.
- The guide refreshes after a sync and after practice, not on every open (Pro cost).

### 3. Subject page

Top to bottom:
1. Header: subject, next exam and countdown, hours bar, grade position.
2. **Topics** from the brief. Each topic shows its state: *seen → can explain → exam-ready*, filled from evidence
   (quiz/mock answers, teach-back, card performance). When revision is due it reads "worth a refresh"; it never goes red
   and never drops to zero. Clicking a topic opens its detail: a more exact Claude summary, its pages (links into the
   reader), its cards, and a **Teach it** button.
3. **Lectures**: one row per PDF, opening the reader; a "lesson" link if one was made.
4. **Practice**: cards (due / total, review), quiz (open questions), mock exam, cards-and-quiz chat, mistake patterns.
5. **Exam info**: free box for anything: pasted text, dropped files (old exam, photo of the board), prof's hints,
   format, duration. Used for toughness and for quiz/mock style. When empty, answers say "estimate from slides only".
6. **One-page sheet**: grows as topics reach "can explain": key formulas, definitions, typical traps. Printable.
7. **Review page** link (see 6).
8. **Files**: the existing list (add files, open externally, Moodle badges), small, at the bottom.

### 4. Reader

- The PDF is the main view (existing reader: navigation, zoom, search, outline, last position, section notes).
- A Claude column beside it that always knows the current page and any selection. Ask about the page, or select a
  formula/paragraph and ask about that. Answers cite pages as links. Depth control at the top of the column.
- **Lesson for this lecture**: about half a page, generated only on request, saved, linking to pages. Regenerate on
  request.
- Existing section notes stay; they are part of the context Claude gets.

### 5. Practice

- **Starter cards**: a small automatic set per lecture after its digest (size is the builder's call, roughly 5–8).
- **Cards-and-quiz chat** per subject: the user steers ("more on the remainder term", "harder", "only VO 3–5");
  scope line before generating; base instructions as in 1.
- **Own questions, subtly**: now and then a question the user asked in the reader returns as a card among normal ones,
  with no "you asked this" framing and no extra weight.
- **Open-question quizzes**: user types the answer; Claude grades against the material: what was right, what was
  missing, and the page that covers the gap. Results update weak topics.
- **Mock exam**: timed, in the format from Exam info (or a sensible default from the slides), graded in points.
  Grade from points as a percentage: `< 50 → 5`, `< 62.5 → 4`, `< 75 → 3`, `< 87.5 → 2`, else `1`. Shown with the
  Austrian names (Sehr gut … Nicht genügend) and one line on what cost the most. Feeds the guide and the grade range.
- **Teach it to Umberto**: the user explains a topic; Claude plays a smart student who doesn't get it, asks follow-ups
  and pokes at weak spots, until it "gets it" or points to the exact page to reread. Outcome feeds the topic state.
- **Mistake patterns**: every wrong quiz/mock answer is typed (concept gap, calculation slip, misread question). The
  subject shows the pattern ("lost points mostly from sign errors, not concepts") once there is enough data.
- Spaced repetition stays SM-2-like (FR-UMB-11), on the existing quiz-card store, extended with topic and source.

### 6. Review page (per exam)

Available any time, aimed at the last days. Two clear parts:
- **What you have down**: topics at exam-ready, mock grades, the one-page sheet.
- **Repetition**: weak and "worth a refresh" topics in order, with their cards and pages, ready to go through.

### 7. Study time

Umberto counts its own time per subject: a PDF, chat, quiz, mock or teach-back open and the user active (input within
the last few minutes; idle cutoff is the builder's call). Stored per day per subject; fills the hours bars.

## Build order (each step usable on its own)

1. Context engine (digests, briefs, history, depth control) + reader with the Claude column and lessons.
2. Subject page with topics, topic states, Exam info, files at the bottom, one-page sheet.
3. Practice: starter cards, cards-and-quiz chat, open quizzes, mocks, teach-back, mistake patterns, own questions.
4. Home study guide, grade position, Plan in Orazio, review page, study time.

## Spec changes to make

- Section 7 (Umberto): rewrite FR-UMB-05..12 and add requirements for the items above.
- Routing table (FR-AI-04): add digest, reader Q&A, lesson, brief update, cards/quiz/mock generation and grading,
  teach-back, study guide; all `claude`.
- AI layer: staged read-only file access for digests and Deep questions (risky area: Sonnet builds, Opus audits).

## Privacy decision (user, 2026-12-10)

Everything Umberto handles is uni material and may go to Claude in full: lecture files, section notes, typed quiz
and mock answers, teach-back explanations, reader and cards-and-quiz chats, Exam info (text, photos, files), grades
and grade composition. The AI layer's privacy gate gets these as declared non-private input kinds for Umberto's task
types (code change in a risky area: Sonnet builds, Opus audits). Everything else (thoughts, reviews, mail, Tito logs,
calendar contents) stays private as before. Dev-time builder models still get code and synthetic data only, never
the user's real uni material.

## OpenCode fallback when Claude credits run out (user, 2026-12-10)

When the Claude provider answers with the usage-limit error (the CLI result matching "limit", already mapped to
`ProviderUnavailableError` in `claudeCli.ts`), **all Umberto AI tasks** switch automatically to an OpenCode provider
(`opencode run -m <model>`, headless, prompt via stdin or brief file, no shell). Other personas' tasks are not
affected and keep the normal queue-and-retry behaviour.

- Model order: the project's model table defaults (`hy4-flash-free`, then `beam-free`, then `iceman-free`); never a
  banned model. The order is a setting, not code.
- Umberto shows one calm line while in fallback ("Using backup model until Claude is back") and marks answers made by
  it. It probes Claude again after the limit window (or hourly) and switches back by itself.
- Text only: OpenCode models get digest text, never page images. If a new PDF arrives during fallback, its digest is
  made from extracted text and flagged to redo visually once Claude is back.
- If every fallback model fails (shared free quota), work waits in the queue as today.
- **Privacy trade-off, accepted by the user:** free OpenCode models may store or train on prompts. In fallback, the same
  Umberto material that goes to Claude (slides, notes, answers, chats, Exam info, grades) goes to them.

## Who builds what

Follows the project's agent workflow (CLAUDE.md). Simple, pure-logic pieces go to OpenCode builders
(`hy4-flash-free` by default, `beam-free` second), with a Claude verifier: the grade-from-points function, the
"points needed" calculator, topic-state rules, the study-time counter, SM-2 changes, scope-line parsing, mistake-type
tallies. UI goes to a Sonnet subagent through frontend-chain. The AI layer, privacy gate change, staged file access and
data-folder writes are risky areas: Sonnet builds, Opus audits. OpenCode briefs contain code and synthetic test data
only. Commits are made as the user, with no Claude attribution.

## Calls made after the builder check (planner's calls, correctable)

- **How Claude sees pages.** Step 1 starts with a spike: Umberto renders the needed pages to PNG (pdf.js already in the
  app) into a fresh staged folder holding only those files, runs the CLI there with only the Read tool allowed, and
  deletes the folder after. Digests are made in chunks (about 10 pages per call) and merged. If the CLI can't read
  images reliably, fall back to approach A (extracted text) for digests and keep the depth control, with Deep sending
  more digest text instead of images.
- **Exam info files.** Images and PDFs dropped there are digested the same way; a file can be marked "old exam", which
  makes it the format source for mocks. Other types: listed only.
- **Grades.** Grade composition and earlier results are structured fields per course (not parsed from Exam info). The
  50 / 62.5 / 75 / 87.5 thresholds are the default for every course and editable per course.
- **Hours deserved.** Claude proposes hours per exam with a reason; code clamps them to the days left. The guide hands
  Orazio hours per exam, dates and weak topics; the exact contract with FR-ORA-31 is defined in the plan. Exams without
  an Orazio milestone don't appear in the guide; the subject page offers "add exam date" (creates the milestone).
- **Cost and triggers.** All Claude work goes through the existing queue (FR-AI-06, pausable). Priority: the file open
  in the reader, then new digests in order of nearest exam, then brief updates (batched after a sync), then the guide
  (after a sync or a practice session, at most once per hour). On the Pro limit, work waits calmly and resumes.
- **Topic identity.** Topics have stable ids. When the brief regenerates, Claude gets the old topic list and must map
  old ids to new ones (keep, rename, split, merge); cards and states follow the mapping.
- **Topic state** is computed in code from logged results, with each card, question and teach-back tagged to topics
  by Claude. Rules: can explain = a passed teach-back or 3 correct open answers; exam-ready = can explain plus card
  recall at or above 80% over the last 2 weeks; "worth a refresh" when the SM-2 due date passes. Thresholds live in one
  place and are tunable.
- **Existing code.** `Reader.tsx` and `NotesColumn.tsx` are extended; `quiz/` and `plans/quiz.ts` are replaced by the
  new practice code; existing quiz cards are kept and get topic tags on the first brief.
- **Storage and devices.** Digests, briefs, chats, cards and study time all live in the data folder and are versioned
  (digests are text and cost allowance to regenerate). Until multi-device (P4) only the main PC generates; after P4
  only one PC generates digests, chosen in settings.
- **Chat history**: a rolling summary plus the last 10 turns per conversation.
- **Mocks**: the timer is advisory and can be paused; a mock is saved as it goes. Questions are generated with
  reference answers and points; grading uses them, so grades stay stable.

## Spike result (2026-12-10, synthetic 3-page PDF in `test/fixtures/study/`)

- Claude Code's Read on a whole PDF returns each page's text **and** page image: formula, bar heights (B tallest, 9)
  and table were all readable. No extra tools needed.
- Read with a `pages` range needs `pdftoppm` (poppler), which is not installed. So Umberto never uses page ranges:
  it splits each lecture into chunk PDFs of at most 10 pages (pdf-lib, in main) and stages those whole.
- Not yet verified end to end: headless `claude -p` on this PC. `claude` is not on PATH, and the copy bundled with the
  desktop app answers "Not logged in". The user installs and signs in to the Claude Code CLI once (BR-12), or sets
  `AOS_CLAUDE_PATH`; the final manual check covers the headless run.

## Left to the builder

File layout under the data folder, digest format details, brief size limits, exact slider control, starter-set size,
idle cutoff, card/quiz storage schema extensions, visual design (via frontend-chain).
