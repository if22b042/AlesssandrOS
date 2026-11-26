# AlessandrOS: progress

Plain-language status: what is built, what you need to do, what you can test. Updated after every finished piece.

Last updated: 2026-11-26, 20:15 · Code on GitHub: https://github.com/if22b042/AlesssandrOS (branch `p1-m1-foundation`)

---

## Where we are

- The **foundation and all back ends** for phases 1 to 4 and the Claudio logic of phase 6 are built, checked by a
  second model, and committed. 798+ automatic tests pass.
- The **look is decided** (see `DESIGN.md`): theme *Midnight*: deep midnight blue, cool white, huge thin numerals,
  square surfaces, one azure accent; each goal has its own night colour. You said "over the top": that is the giant
  clock and the big figures, not glitter.
- **Screens built so far:** the shell (persona dock on the left), **Home** and **Settings**. Being built now:
  **Orazio** (calendar), **Carmine** (workout log), **Alessandro** (morning/evening/weekly/catch-up).

## Done so far (newest first)

| Piece | What it means for you |
|---|---|
| **Home screen** | Greeting, a giant clock, today as a "day line" (each block in its goal colour with its title, a needle at now), the next block with a countdown beside the clock, recurring tasks with "Done". |
| **Settings screen** | Start with Windows, escape hotkey (shows the one really in effect), local model name, Tito exclude list. |
| **Everything connected inside the app** | Moodle sync every 6 h, SOGo calendar every hour, mail every 30 min, weather every 2 h, games, chats, projects, Tito, history; all checked for bad input. Passwords can be saved but never read back by the screen. |
| **Claudio back end** | Reads your Claude setup (your CLAUDE.md rules, 51 skills), draws what triggers what, writes decision rules into a marked section of CLAUDE.md (never touching the rest, backup first), proposes hooks only after you see them, and counts token usage per day/project/chat. |
| **Fabio back end** | Projects list, start/stop a project and open its site, running status, STATUS.md reading and adding to-dos, "Update status" via Claude, open folder / editor / start Claude there. |
| **Emilio back end + SOGo** | Reads Gmail and FHTW mail **read-only** (never marks read, never deletes or sends), summarises each mail with the **local** model, flags important ones, turns reservations / timetable changes / deadlines into suggestions you approve, `[AOS]` mails to yourself become commands. SOGo calendar sync over a secure connection only. |
| **Claudio chat index** | Finds all your Claude Code chats (109 right now), folds worktree chats into their project, folders, search, one-click resume. Reads huge chat files without loading them whole. |
| **Giacomo back end** | Finds your Steam games in all 4 libraries (19 installed) with cover art, plus .exe games you add. |
| **Moodle + safe passwords** | Moodle sign-in keeps only an access key, encrypted for your Windows user; downloads course files into `uni/<semester>/<course>/`; deadlines become milestones. |
| **CIS import** | Reads the CIS calendar file (repeating lectures, time changes, cancellations); re-import updates only what changed and keeps your edits. |
| **Command bar understanding** | English/German/Italian: `run 6 km tomorrow 7:00`, `thought: …`, `todo TrackLab: …`, `bench 5x5 80`, `run 5x1km 4:30`. |
| **Tito** | Records which app is in front, idle time, per day; sleep is not counted; tested for real on this PC. |
| **Ritual logic** | What counts as done, missed blocks, catch-up after gaps, consistency without streak punishment, surprise celebrations. |
| **Carmine maths** | 1-rep max, best sets, weekly volume, pace per split, best 1 km / 5 km / 10 km / half-marathon times, next-set suggestion. |
| **AI layer + privacy check** | Private data only ever goes to the local model; Claude gets neutral summaries only and runs with no tools. |
| **History, backups, restore** | Every change versioned; restore any file / folder / moment; backups include the full history. |
| **Data core, calendar maths, shell, skeleton** | Crash-safe Markdown files you own; repeating events and time zones done right; full-screen app, tray, hotkey. |

## In progress right now

- **Orazio calendar screen** (week/day/month/year, drag to create and move, goals, constraints, CIS import button)
- **Carmine screens** (fast lifting and running entry, progress charts)
- **Alessandro screens** (morning with your 3 thoughts and suggestions, evening, weekly recap, catch-up)
- **Last wiring** (Claudio channels, tray "Pause Tito", small fixes)

## Coming next (no input needed)

- Command bar window (hotkey from anywhere), Umberto (Moodle courses + PDF reader with notes), Fabio, Giacomo,
  Claudio, Tito, Emilio and Matteo screens, then phase 7 plans (study, training, learning videos).

## Waiting on you

1. **Install the Claude command-line tool** (for tasks that go to Claude, like project status and plans):
   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```
   then run `claude` once in a terminal to sign in.
2. **Install Ollama** from https://ollama.com and the local model:
   ```powershell
   ollama pull qwen3:8b
   ```
3. Later, inside the app: sign in to Moodle, add your Gmail **app password** and FHTW password (stored encrypted).

## What you can test right now

Open a terminal in `A:\Documents\AlessandrOS`:

```powershell
git pull
```

```powershell
npm install
```

To see the app with **made-up demo data** (a sample day of blocks, two goals, two recurring tasks):

```powershell
node scripts/seed-demo.mjs .dev-data
```

```powershell
npm run dev
```

You should see the full-screen app with the dock on the left, the giant clock, the day line with coloured blocks,
the next block beside the clock, and Settings at the bottom of the dock. Win+Esc (or Ctrl+Alt+H) hides it.
Run the checks yourself with `npm run check`.
