# AlessandrOS: progress

Plain-language status: what is built, what you need to do, what you can test.

Last updated: 2026-12-15 · Code: https://github.com/if22b042/AlesssandrOS (branch `p1-m1-foundation`)

---

## Where we are

**Phases 1 to 8 are built**, checked by a second model, and committed. 1,741 automatic tests pass, the app builds,
a **Windows installer** builds, and every screen passes the design checks (Hallmark lint 0 failures across 107 files;
Impeccable audit done, see `docs/audit-2026-11-27.md`). The **phone app** is written (`android-app/`) but not yet
built on a phone, because this PC has no Android SDK. Phase 9 (Garmin watch) stays a separate project, as agreed.

What is NOT verified yet: anything that needs your real accounts or tools (Moodle, Gmail, FHTW mail/calendar,
Claude CLI, Ollama), because I never use your passwords. The screens were checked with made-up demo data.

## Everything in the app (dock on the left)

| Screen | What you can do |
|---|---|
| **Home** | Giant clock, today's day line in goal colours, next block with countdown, recurring tasks, important-mail count, weather, goal progress, predicted race time, this week's learning videos. |
| **Orazio** (calendar) | Week/day/month/year, drag to create/move/resize, repeating events ("this one / whole series"), goals with colours and targets, milestones, recurring tasks with countdown, your fixed times (sleep, meals, commute, work), feedback on the schedule, CIS file import, plans panel (study and training plans as a preview you accept). Undo/redo. |
| **Alessandro** (rituals) | Morning screen (yesterday's review, 3 thoughts, suggestions to accept/dismiss, today), evening shutdown (tick off, tomorrow, alarm time), weekly recap, catch-up after days away (lighter re-plan or fresh start), surprise celebrations. Opens by itself once each morning. |
| **Umberto** (uni) | Moodle sign-in (only an encrypted key is kept), courses by semester, PDF reader with notes next to each page and a Claude column, add your own PDFs/zips, subject page (topics, exam date), practice with teach-back, study guide, study time, grades, "Plan" into Orazio. See "Umberto steps 1 to 4" below. |
| **Carmine** (training) | Log lifting (exact sets, reps, kg, RPE, warm-ups, copy last session, +2.5 kg hints) and running (exact splits, live pace, quick fill like 5 × 1 km @ 4:30); progress charts (1-rep max, volume, weekly distance, pace by kind, best 1 km / 5 km / 10 km / half). |
| **Fabio** (projects) | Project cards (running or not, goal, open to-dos), start + open the site, dashboard (to-dos, progress, approx. time spent, chats), Update status via Claude, open folder/editor/Claude. |
| **Filippo** (files, from Fabio) | Obsidian-like notes for your data folder and projects: tree, editor with preview, `[[links]]`, backlinks, graph, search, history of every note. |
| **Giacomo** (games) | Your Steam games with covers (19 found), play, add .exe games. |
| **Tito** (screen time) | Today/week by app, site, category, project, device; nudges when you drift off a study/project block (notification after 5 min, full-screen reminder after 10 more), never during games. Stays on this PC. |
| **Claudio** (Claude) | All your Claude Code chats grouped by project with resume; a live graph of your setup (rules → skills → agents → hooks), "What would happen?" for a task; decision rules written safely into CLAUDE.md; hooks only after you see the exact change; token usage charts. |
| **Emilio** (mail) | Important mail first, summaries by the local model, correct the importance, rules; reservations/timetable changes become suggestions. |
| **Matteo** (weather) | Vienna now, next hours with rain chance, 3 days. |
| **Command bar** | Ctrl+Alt+Space anywhere: `run 6 km tomorrow 7:00`, `thought: …`, `bench 5x5 80`, `open TrackLab`, `todo Fabio: …`; search across everything. |
| **Settings** | Start with Windows, hotkeys, local model, Tito exclude list, accounts (passwords encrypted), **Data safety** (backups, restore a backup, integrity), history and restore: every file's timeline with side-by-side diff, "everything as of Tuesday 18:00" with a preview first, deleted files, sync conflicts. |

## Waiting on you (in this order)

1. **Install the Claude command-line tool** (plans, project status, video picks, "what would happen"):
   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```
   then run `claude` once and sign in.
2. **Install Ollama** (private things: thoughts, mail, reviews) from https://ollama.com, then:
   ```powershell
   ollama pull qwen3:8b
   ```
3. **In the app:** Settings → Accounts (Gmail app password, FHTW password), Umberto → sign in to Moodle,
   Orazio → Import CIS timetable, Orazio → your fixed times (sleep, meals…), Fabio → add your projects.
4. **Phone app:** install Android Studio (it brings JDK 21 and the Android SDK), then follow
   `android-app/README.md`. On the PC: Settings → Phone → "Allow my phone to sync" → "Show pairing code".
   Expect a few small compile fixes on the first build (it has never been compiled).

## Try it now

In `A:\Documents\AlessandrOS`:

```powershell
git pull
```

```powershell
npm install
```

With made-up demo data (one sample day, two goals, two recurring tasks):

```powershell
node scripts/seed-demo.mjs .dev-data
```

```powershell
npm run dev
```

While developing, everything is stored in `.dev-data` (never your real folder). Win+Esc or Ctrl+Alt+H hides the
app; Ctrl+Alt+Space opens the command bar. Run the checks with `npm run check`.

## Install the real app (instead of `npm run dev`)

```powershell
npm run dist
```

This creates `dist\AlessandrOS-Setup-0.1.0.exe`. Run it (Windows SmartScreen warns because the app is not signed:
"More info" → "Run anyway"). Your real data then lives in `A:\Documents\AlessandrOS-data`. Details: `docs/INSTALL.md`.

## Umberto steps 1 to 4 (2026-12-10 to 12-11, merged into `p1-m1-foundation`)

1. **Context engine and reader:** lecture digests (chunked, ordered by nearest exam), chat history, subject brief, "ask" and
   "lesson" with depth-aware context, Claude column in the reader.
2. **Subject page:** topics and their state, topic detail, study sheet, exam date.
3. **Practice:** generation, grading and teach-back, new practice screens (replace the old quiz screen).
4. **Study guide:** study guide, study time, grades, Plan in Orazio, home study guide, review page.

When Claude credits run out, Umberto tasks fall back to OpenCode (confined, deny-all; private summaries stay Claude-only).
Plans: `docs/superpowers/plans/2026-12-10-umberto-step*.md`. Not tried with your real Moodle material yet.

## Watch API (Phase 9, 2026-12-03, branch `claude/p9-watch-api-4745fd`, not merged)

The app now answers the Garmin watch (Carmine) on `http://127.0.0.1:47840`, this PC only: today's blocks, tomorrow's
first block and the next 3 Moodle deadlines (`/watch/today`), the gym list by body part (`/watch/gym`), and workout
uploads from the watch (`POST /watch/workout`, stored as normal private workouts, never twice). At the start and end of
each **study** block it sends a "Focus" push to your ntfy server. Plan and decisions:
`docs/superpowers/plans/2026-12-03-watch-api.md`. Not tried yet with the real watch or a real ntfy server.

To set it up:
1. Settings → Watch → **Make key**, copy it into the watch's settings (it is shown only once; "New key" replaces it).
2. Expose it to the watch through Tailscale:
   ```powershell
   tailscale serve --bg --set-path /aos http://127.0.0.1:47840
   ```
   The app answers both with and without the `/aos` prefix, so it works however Tailscale forwards the path.
3. Settings → Watch → Focus pushes: your ntfy address (e.g. `http://127.0.0.1:8090`) and topic. Empty = off.
4. Settings → Watch → Body parts: pick a body part for each exercise (anything not set goes under "Other").

## In progress

- **Orazio multi-day select and UI restyle** (branch `p1-orazio-multiday`, not committed yet): select several days in
  week and month views, new tokens/dock/shell styling, a screen error boundary.

## Still to come

- First real-account runs together with you (Moodle, Gmail, FHTW mail and calendar, CIS file) and fixes from what we see.
- First phone build on your device.
- Push `p1-m1-foundation` (18 commits ahead of GitHub) and merge the watch branch `claude/p9-watch-api-4745fd`.
- Tidy the finished worktrees (`umberto-s1`, `umberto-s2-4`).
- Merging the branch into `main` on GitHub: open
  https://github.com/if22b042/AlesssandrOS/compare/p1-m1-foundation and create the pull request yourself
  (I do not push to `main`).
- Phase 9 (Garmin watch / automatic TrackLab) as its own project, when you want it.
