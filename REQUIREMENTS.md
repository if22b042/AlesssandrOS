# AlessandrOS: Requirements

Status: exploration / requirements. Nothing built yet. Last updated 2026-11-26.

## 1. What it is

A personal, full-screen "operating system" app for Alessandro's Windows PC, later mirrored on Android.
It is the one place to plan the day, study, run projects, launch games and see where time goes.
Every part of the app is a persona with an Italian name that sounds like what it does.

**Why:** one system that plans everything exactly, nudges toward the plan, learns from what actually
happened, and connects uni, training, projects and Claude in one place.

### Personas

| Name | Part | Origin |
|---|---|---|
| **Alessandro** | Personal improvement: morning/evening/weekly rituals, 3 thoughts, suggestions, command bar | you |
| **Claudio** | Everything Claude: chats, usage, instructions graph, skills, agents, launching Claude | Claude |
| **Orazio** | Calendar, goals, milestones, recurring tasks, plans | *orario* (timetable) |
| **Umberto** | Uni: Moodle, PDFs, notes, revision | Uni |
| **Fabio** | Projects: launcher, dashboards, STATUS.md | chosen by Alessandro |
| **Giacomo** | Games launcher | *giochi* |
| **Tito** | Screen time, nudges | *tempo* |
| **Matteo** | Weather | *meteo* |
| **Filippo** | Obsidian-like file explorer and notes (under Fabio for now) | file |
| **Emilio** | Email (all linked accounts incl. FHTW SOGo) | e-mail |
| **Carmine** | Garmin / TrackLab | Garmin (later) |

## 2. Platforms and data

- **PC is the main device.** Full-screen Windows app, starts with Windows, behaves like the OS.
- **Android app comes later** (alarms, calendar, phone screen time). Syncs with the PC whenever the PC is on.
- **All personal data lives in one folder Alessandro fully controls** (thoughts, notes, commands, calendar,
  feedback, Tito logs, settings). Prefer plain readable files (Markdown/JSON) so data is usable without the app.
- **Local only, no cloud (for now).** Devices: main PC, uni laptop (both full AlessandrOS, synced via Syncthing),
  Android later. Changes sync when two devices are on at the same time. Future: some non-private data may move to
  the cloud for easier sync; private data never does.
- **Data folder:** `A:\Documents\AlessandrOS-data`.
- **Automatic backups** of the data folder (nightly). **Controlled in the UI:** choose target(s) (drive, USB,
  synced folder), schedule, see last backup, restore.
- **Note:** private data (thoughts, reviews, mails, Tito data) is processed by a local model and never leaves the PC; other AI tasks go to Claude;
  storage stays local.
- **Account credentials** (Moodle, mail) are entered by Alessandro and stored in Windows Credential Manager, never in the data folder.

## 3. Alessandro: personal improvement (own section, not under Claudio)

The part of the app that is about Alessandro: rituals, reflection, suggestions.
- **AI split (decided 2026-11-26): local model for private data, Claude for the rest (for now).**
  - Local: runs on this PC via Ollama (not installed yet). Hardware checked: GTX 1060 6 GB + 16 GB RAM, so
    ~7–8B models (4-bit) run well; good for summarising, sorting and short suggestions, weaker at complex planning.
  - Private (local, confirmed): 3 thoughts, daily/weekly reviews, schedule feedback, Tito activity data, email contents.
  - Claude (confirmed): study/training plans, video recommendations (web search), Moodle material, project STATUS, Claudio.
  - Where a task needs both (e.g. re-planning from reviews), the local model reduces private data to a neutral
    summary first, and only that goes to Claude.
  - Small AI layer so each task names its provider and it can be swapped later.
- **Linked with Filippo:** all of it (thoughts, reviews, commands, feedback) is Markdown, viewed and linked there.
- The suggestions below are made by this section ("Alessandro suggests"), not by Claudio.

### Morning screen (one screen)
1. **Yesterday's review:** plan vs. what actually happened, done/skipped blocks, where time went instead, likely reasons.
2. **3 thoughts:** prompt to write 3 thoughts for the day. Stored permanently, browsable.
3. **Suggestions:** derived from thoughts, yesterday's review and weather. Calendar changes
   and project to-dos, each accepted or dismissed with one click. **Calendar changes are never applied without a yes.**
4. **Today:** the day's blocks and Matteo's weather.

### Evening shutdown (~1 minute)
Tick off the day, preview tomorrow, confirm the alarm.

### Weekly review (Sunday, appears in the calendar)
Progress per goal, what kept slipping, a re-plan of the coming week (approved like any suggestion).

### Command bar
- Global hotkey, one input line anywhere on the PC. Free text: "run 6 km tomorrow 7:00", "open TrackLab",
  "thought: call mum", "add to Umberto: …".
- **Every command is also saved** as a note in the data folder, next to the other notes.

## 4. Orazio: calendar

AlessandrOS **is** the calendar (no existing calendar to migrate). Must be very easy to schedule anything.

- **Import:** FHTW CIS timetable via its calendar file export; all of it visualised.
- **Three layers:**
  - *Time blocks:* lectures, appointments, study and training blocks.
  - *Milestones:* exams, the half marathon, deadlines.
  - *Long-term goals:* span weeks/months.
- **Goal colours:** every block can belong to a goal and takes its colour (a run is coloured as part of the half-marathon goal).
- **Views:** day, week, and a zoomed-out semester/year view showing goals and milestones.
- **Recurring tasks with countdown:** not placed at a time; shows time left until it "expires"
  (e.g. water plants every 3 days). Clicking it resets the countdown.
- **Feedback on the schedule:** Alessandro can comment on the schedule or individual events
  ("8:00 runs are too early"). Feedback is stored and taken into account in all future planning.
- **Missed blocks get re-planned:** Alessandro suggests a new slot instead of the block disappearing.
- **Blocks launch things:** when a block starts, open what it needs (study block → Umberto at the right PDF and page;
  project block → start the project and its site). Tito treats this as on-plan.

### Personal learning goals (outside university; Orazio, not Umberto)
- Alessandro writes a goal in free text ("I want to get better at organic chemistry").
- Each week Orazio recommends a set number of videos (e.g. 2/week) for that goal *and* for neighbouring
  domains that matter for it.
- Proposals:
  - Found by Claude (web search via the Claude Code subscription); no extra API account needed.
  - It is a long-term goal with its own colour.
  - Quick feedback per video (watched / too easy / too hard / not useful) steers the next picks.
- **Decided:** recommendations appear as a weekly list, not as calendar blocks. Watch whenever.
  Proposal: the list shows on the goal and on the home screen; unwatched videos carry over; the weekly review shows what got watched.

### Plans
- Goals and milestones drive plans. Adding a milestone with a goal makes Alessandro offer a plan.
- **Study plans** for exams: from exam dates, free time and course material.
- **Training plans** (e.g. half marathon): using TrackLab data read from the PC.
- Plan blocks are written into the calendar in the goal's colour.
- Generated through the AI layer; default Claude via the existing Claude Code subscription (no paid API).

## 5. Umberto: uni

- Connect to FHTW Moodle; pull course PDFs.
- Built-in PDF reader; **notes next to each section**, stored locally.
- Alessandro can **add material to Umberto at will** (own PDFs, files).
- **Revision from notes:** turn PDF notes into quiz questions; Orazio schedules spaced reviews before the exam.
- **Moodle watcher (confirmed feasible):** new files, assignments and deadlines become milestones in Orazio.

## 6. Fabio: projects

- Projects are added manually (no auto-scan of Documents).
- Each project is a card: click starts it if needed (e.g. TrackLab's local server) and opens the website it builds.
- **Dashboard per project:** goal, to-dos, open items, running status (start/stop), time spent (from Tito),
  last touched, quick actions (open folder, open in editor, start Claude there).
- **"Update status" button:** runs Claude in the project folder with one job: read the repo and past Claude
  conversations for that project, write goal / to-dos / open items / progress to the project's `STATUS.md`.
  The dashboard reads that file. (Replaces any daily automatic rule; a scheduled refresh can come later.)

## 7. Giacomo: games

Games tab; clicking a game runs its .exe.

- **Steam games detected automatically** (verified 2026-11-26: Steam installed, path in registry
  `HKCU\Software\Valve\Steam`, 3 libraries: `C:\Program Files (x86)\Steam`, `D:\SteamLibrary`, `A:\SteamLibrary`).
  Read `libraryfolders.vdf` + each library's `appmanifest_*.acf` for installed games; launch via
  `steam://rungameid/<appid>`; cover art from Steam's local library cache. New installs/uninstalls picked up automatically.
- Non-Steam games (.exe) added manually.
- Proposal: Giacomo shows playtime from Tito per game.

## 8. Tito: screen time

- Tracks time per app on the PC (always running, tray). Phone tracking later with the Android app.
- **Compares actual activity to the calendar and nudges**, escalating: notification first, then a full-screen
  reminder to dismiss. No app blocking (proposal; can be made stricter).
- Feeds the next-day review and per-project time.
- **Privacy:** exclude list; data never leaves the PC.

## 9. Claudio: everything Claude

Responsible only for Alessandro's Claude data and setup: chats, usage, design skills, skills, agents, instructions.

- Start Claude in any project.
- **Usage:** token usage per day, project and chat, read from the local session files.
- **Skills and agents:** browse all installed skills (incl. design skills) and sub-agents, what each does and when it triggers.
- **Graph of the current Claude setup:** instructions (CLAUDE.md), skills, sub-agents, hooks as nodes;
  edges show what triggers what. Two edge types: dashed "Claude decides" (description-based) vs.
  solid "always" (hooks).
- **Decision nodes:** create new rules for Claude in the graph. Written to the instructions file as
  plain-English rules inside a section the app manages (rest of the file untouched).
  Global by default (`~/.claude/CLAUDE.md`), optionally per project (project `CLAUDE.md`).
  Where possible, a decision node can become a real hook.
- Graph layout stored in a separate file, not in CLAUDE.md.
- Project switcher: global view, or global + that project's nodes (project-only nodes marked).
- **Chats (organised Claude Code sessions):**
  - Lists every Claude Code session on the PC (CLI and desktop Code tab share the same local store,
    `~/.claude/projects/<folder>/<session-id>.jsonl`; verified 2026-11-26: 107 sessions across 40 folders,
    many of them worktree folders of the same project).
  - **Groups them:** by project automatically (worktree sessions folded into their parent project), plus
    Claude-generated title and short summary per chat, plus Alessandro's own folders (drag chats in).
  - **One click resumes** the chat in Claude Code (`claude --resume <id>` in the right folder).
  - Search across chats. **Also reachable from each project in Fabio** (that project's chats, same actions).
  - Organisation (folders, titles) stored in the data folder; `~/.claude` is only read, never changed.
  - Limitation: claude.ai chat conversations (not Claude Code) are not stored on the PC; only importable
    read-only from a claude.ai data export.
- **"What would happen?" mode:** type a task, the graph highlights the likely path (rules, skills, sub-agents).

## 10. Matteo: weather

Vienna only (for now). Shown on home and morning screens. Rain during an outdoor block → Alessandro suggests moving it.

## 10b. Emilio: email

- Accounts: **Gmail** and **FHTW SOGo**.
  Gmail login options for the builder: Gmail app password over IMAP (simplest, needs 2-step verification on)
  or Google OAuth (a personal Google Cloud project; in "testing" mode its sign-in expires every 7 days).
- Emilio shows what mail arrived and **especially flags anything important** to look at
  (summary + "look at this" list on the home/morning screen).
- **FHTW SOGo** (`sogo.technikum-wien.at`, verified 2026-11-26: SOGo web UI up, CalDAV endpoint `/SOGo/dav/`
  answers and requires login): mail via IMAP, calendar via CalDAV.
- **CIS timetable changes:** CIS only offers a one-time calendar file. Changes that reach the SOGo account are
  picked up automatically. **Support both paths:** if lectures change in the SOGo calendar, Orazio syncs it via
  CalDAV directly; if the change arrives as an email, Emilio reads it and proposes the change in Orazio
  (approve / dismiss). Which one FHTW actually uses is seen on first connection.

## 10c. Filippo: file explorer (Obsidian-like), a sub-part of Fabio for now

- Built-in explorer and Markdown editor in the style of Obsidian.
- Proposals: folder tree; Markdown notes edited in place; `[[links]]` between notes with backlinks;
  graph view of how notes connect; quick search (shared with global search).
- Everything AlessandrOS writes (thoughts, commands, reviews, feedback, PDF notes) is plain Markdown in the
  data folder, so it all shows up and links up here.
- **Scope (decided 2026-11-26):** the AlessandrOS data folder + the project folders registered in Fabio (incl. STATUS.md).
  Lives under Fabio for now (each project opens in Filippo; the data folder is one more entry there).
  Obsidian Vault and arbitrary folders: later.

## 11. Carmine: Garmin (later, separate project)

- An agent/place to interact with TrackLab data without opening TrackLab.
- Watch work (Connect IQ, alarms on the watch) is its own future project.
- Later idea: sleep/recovery data shapes plans.

## 11b. Cross-cutting requirements (agreed 2026-11-26)

- **Easy way out:** one hotkey always minimises AlessandrOS to the tray. It never gets in the way of a game or anything urgent.
  Tito never nudges during a scheduled game.
- **Ritual time budgets (hard requirements):** morning screen ≤ 3 min, evening shutdown ≤ 1 min, weekly review ≤ 10 min.
- **Claude usage:** app AI tasks run through Claude Code with the existing Claude Pro login, so no extra payment;
  they share Pro's usage limits with coding. Background tasks are batched (e.g. weekly re-plan once on Sunday) and
  their usage is visible in Claudio.

## 11c. Decisions from requirements review (2026-11-26)

- **Basic Tito moves into phase 1** (recording the active window only; nudges stay in phase 5).
- **Storage: everything is Markdown files** (with frontmatter fields) in the data folder: blocks, goals, milestones,
  thoughts, reviews, to-dos, feedback, commands. The app keeps a fast index (e.g. SQLite) that can always be
  rebuilt from the files. Obsidian-compatible; Filippo shows everything natively.
- **Alarms:** PC notifications only until the Android app (phase 8). No early Android alarm app.
- **Exam dates come from the calendar** (CIS import / SOGo calendar). Orazio recognises exam entries, turns them
  into milestones automatically and offers a study plan.

### Failure modes to design against (anti-goals)
The app fails if Alessandro stops using it because of:
1. **Stress → forgetting entries → falling behind → giving up.** Requirements:
   - Near-zero-effort capture (command bar; most things filled in automatically).
   - **Auto-completion from evidence:** Tito sees the study PDF open in Umberto during the block, or a run appears
     in TrackLab → the block is marked done without asking.
   - **No guilt pile-up:** after missed days there is never a wall of overdue items. One "catch up" screen summarises
     what slipped and offers a lighter re-plan, or a clean fresh start.
   - Rituals can be skipped without consequences; the next one still works.
   - **The catch-up screen acknowledges the gap** honestly and without judgement ("you were away 6 days"),
     optionally asks what happened in one line (local model), and that feeds future planning.
   - **Nothing negative, but positive when kept up:** consistency is rewarded (e.g. "kept it up 12 of the last
     14 days", celebrations, visual progress). No streak that resets to zero and punishes one missed day.
2. **Not being home.** The PC is the main device and Android comes late, so capture away from home needs an interim
   answer (see Open questions).
3. **Boredom.** Over-the-top visuals, visible progress per goal, a weekly recap worth looking at (all confirmed).
   - **Athletic goals show a predicted time** (e.g. predicted half-marathon time from TrackLab data, trending
     against the target time week by week).

## 12. Also included (proposal)

- **Global search** across thoughts, PDF notes, commands, STATUS files and calendar.

## 13. Visual direction

Over the top. Deliberately not designed yet; comes later.

## 14. Build order (agreed)

1. Core PC app: shell, Orazio with CIS import + SOGo calendar sync, Alessandro (3 thoughts, morning/evening), Matteo, basic Tito recording
2. Umberto: Moodle, PDF reader, notes
3. Emilio: Gmail + SOGo mail summaries, important-mail list, CIS change mails
4. Fabio + Giacomo, STATUS.md button
5. Tito
6. Claudio (chats, usage, graph, skills, agents)
7. Study and training plans (+ personal learning goals)
8. Android app (sync, alarms, phone screen time)
9. Carmine and the watch

## 15. Open questions

- ~~**Moodle access**~~ **Resolved 2026-11-26: feasible.** `moodle.technikum-wien.at` public config reports
  `enablewebservices: 1`, `enablemobilewebservice: 1`, `typeoflogin: 1` (direct app login),
  no disabled mobile features, QR login enabled. AlessandrOS can sign in like the official Moodle app
  (Alessandro enters credentials once; only the returned token is stored) and read courses, files,
  assignments and calendar events. Moodle sync and the Moodle watcher are both in scope.
- ~~CIS export~~ Resolved: one-time file only; changes come via SOGo (see Emilio).
- ~~Backup target~~ Resolved: configurable in the UI.
- ~~Data folder~~ Resolved: `A:\Documents\AlessandrOS-data`.
- **Nudge strictness:** escalating without blocking is the current proposal.
- **Away-from-home capture before Android:** proposed mail-to-self via Emilio (`[AOS]` subject); phone web page optional.
- **Second PC:** AlessandrOS must work seamlessly on Alessandro's other PC too. Changes "one PC is the hub".
  Leading option: sync the Markdown data folder peer-to-peer with Syncthing (no cloud; each PC rebuilds its own index;
  Tito records per device and merges).
  **Decided 2026-11-26:** the other PC is a laptop taken to uni. Syncthing, sync happens when both are on (accepted).
  Future option: move some non-private data to the cloud so it syncs more easily; private data stays local.
- ~~Tech stack~~ **Decided 2026-11-26: Electron + React + TypeScript.**
  - Why: unlimited visuals (web tech), Electron gives full screen / autostart / tray / global hotkey / notifications,
    Node runs `claude` and reads the active window; reuses CV Project's `imapflow` + `pdfjs-dist` code (Node 22 installed).
  - Rejected: Tauri 2 (would need Rust for the whole backend; young Android support where alarms/usage access are hardest),
    Python server + kiosk browser (not OS-like), Flutter (new language, weaker PDF/graph tools), WinUI (no Android path).
  - Android later: separate app, possibly reusing React screens via Capacitor plus native code for alarms and usage stats.
  - Sync: PC app hosts a small local server; phone syncs over home Wi-Fi (Tailscale optional for anywhere).
- ~~Which AI for which data~~ Decided: local model for private data, Claude for the rest (see section 3).
- **Agent workflow setup** for this project before coding starts.
