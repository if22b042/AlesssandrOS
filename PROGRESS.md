# AlessandrOS: progress

Plain-language status of what is built, what you need to do, and what you can test.
Updated after every finished piece of work.

Last updated: 2026-11-26, 16:45

---

## Where we are

- **Phase 1, milestone M1 (Foundation)** is almost complete on the branch `p1-m1-foundation`.
- Work runs on its own: builders write code, a different model checks it, I fix what the checks find, then commit.
- Nothing is on GitHub yet.

## Done so far

| Piece | What it means for you |
|---|---|
| **Moodle sync + safe passwords (phase 2, no screen yet)** | Signs in to FHTW Moodle (only the access key is kept, encrypted for your Windows user; your password is never stored), downloads course files into `uni/<semester>/<course>/`, and turns assignment deadlines into milestones. Not yet tried against the real Moodle: the first real sign-in needs a screen. |
| **CIS timetable import (phase 2, no screen yet)** | Reads the calendar file from CIS, including repeating lectures, time-zone changes, moved and cancelled lectures. Re-importing a newer file updates only what changed, never deletes, and keeps your own edits. |
| **Command bar understanding** | Understands typed lines in English, German and Italian: `run 6 km tomorrow 7:00`, `thought: …`, `todo TrackLab: …`, `bench 5x5 80`, `run 5x1km 4:30`. Explicit lines run instantly; anything the AI had to guess is shown to you first. |
| **B4: Tito** | Records which app is in front (every 5 s), idle time, split per day, with an exclude list. Tested for real on this PC. Time while the PC sleeps is not counted. |
| **B7a: ritual logic** | Decides what counts as done (from Tito and logged workouts), finds missed blocks, plans catch-up after gaps, counts consistency without streak punishment, and picks surprise celebrations. |
| **B6: AI layer + privacy check** | All AI goes through one place. Your private data (thoughts, reviews, feedback, workouts, commands, suggestions, screen-time, mail) can only go to the local model on your PC. If a task needs Claude, the local model first writes a neutral summary, and that summary is checked word by word: if it repeats your text, an e-mail, a phone number or a link, it is thrown away and nothing is sent. Claude runs with all tools switched off, in an empty folder. If a model is not available, the task waits calmly and retries later. |
| **B2: history and restore** | Every change to your notes is saved in a history automatically (at most once a minute). You can see every version of a file, compare two versions, bring back one file, a folder, or everything "as of Tuesday 18:00", and recover deleted files. A restore never destroys anything: it is itself a new version you can undo. Nightly backups copy everything including the full history. I tried hard to break it (odd file names, path tricks, undoing a big restore, exact bytes, many things at once) and it held. |
| **B3: shell** | The app opens full-screen, has a tray icon, hides instead of closing, starts with Windows (only in the real build, not while developing), and has an escape hotkey (Win+Esc; if Windows blocks it, Ctrl+Alt+H). The home screen is still a plain placeholder: greeting, date, and a small settings panel. |
| **Carmine progress maths** | From your logged workouts: estimated 1-rep max, best set, weekly volume, pace per split, best 1 km / 5 km / 10 km / half-marathon times, and a "next set" suggestion (+2.5 kg when every set was hit at RPE 8 or easier). |
| **Workout data model (Carmine)** | Lifting with exact sets (exercise, reps, kg, RPE, warm-up) and running with exact splits (distance, time, heart rate, kind). Private data. |
| **B1: data core** | Everything is saved as normal Markdown files you can open yourself, crash-safe, with fields you add by hand kept, a `_trash` folder instead of real deletes, and outside edits picked up automatically. |
| **B5a: calendar maths** | Repeating events, ISO weeks, "does this collide with my sleep time", countdowns; correct across summer/winter time. |
| **B0: project skeleton** | The app, the quality check (`npm run check`) and the shared data shapes. |

## In progress right now

- **Steam game detection** and **Claude chat index** are built but not yet independently checked (not committed).

## Coming next (no input needed from you)

- Check and commit Steam detection and the chat index
- SOGo calendar sync, mail (Emilio) back end

## Waiting on you

1. **The look of the app.** All screens (calendar, morning/evening rituals, Carmine workout entry, command bar) wait for this. Everything else keeps going. When you have 10 minutes, tell me and we decide the visual direction together.
2. **GitHub:** create an empty **private** repository (for example `alessandros`) and send me its URL.
3. **Claude command-line tool** (needed for tasks that go to Claude). Install the native version with:

   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```

   Then sign in once by running `claude` in a terminal.
4. **Local AI model:** install Ollama from https://ollama.com, then in a terminal:

   ```powershell
   ollama pull qwen3:8b
   ```

   That model fits your graphics card (GTX 1060, 6 GB).

## What you can test right now

Open a terminal in `A:\Documents\AlessandrOS` and run:

```powershell
npm run dev
```

What you should see:
- A **full-screen** window with "Buongiorno" or "Buonasera", today's date and a small settings panel.
- A **tray icon** (small circle) near the clock. Closing the window hides it; the tray icon brings it back; tray → Quit really quits.
- Press **Win+Esc** (or **Ctrl+Alt+H** if Windows blocks Win+Esc; the settings panel shows which one is active) to hide and show the window.
- While developing, data goes into `A:\Documents\AlessandrOS\.dev-data` (with its own history) and backups into `.dev-backups`, never into your real folders.

Tell me if anything looks wrong. To run the automatic checks yourself:

```powershell
npm run check
```
