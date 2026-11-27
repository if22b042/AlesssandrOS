# AlessandrOS: Requirements Specification

Version 0.2, 2026-11-27. Status: phases 1–8 implemented (phone app written, not yet built on a device); phase 9 is a separate project. Source of truth for *what* gets built. `REQUIREMENTS.md` is the
exploration record (why and how decisions were reached); where they disagree, this document wins.

---

## 0. How to read this document

### 0.1 Requirement IDs
Every requirement has an ID: `<TYPE>-<AREA>-<NN>`.

| Type | Meaning |
|---|---|
| `FR` | Functional requirement: something the system does |
| `BR` | Business rule: a rule that must always hold, across features |
| `NFR` | Non-functional requirement: quality (speed, privacy, reliability, usability) |
| `DR` | Data requirement: what is stored, where, in which shape |
| `IR` | Integration requirement: external system |

| Area | Part |
|---|---|
| `SYS` | Shell, platform, cross-cutting |
| `AL` | Alessandro (personal improvement) |
| `ORA` | Orazio (calendar, goals, plans) |
| `UMB` | Umberto (uni) |
| `EMI` | Emilio (email) |
| `FAB` | Fabio (projects) |
| `FIL` | Filippo (files, notes) |
| `GIA` | Giacomo (games) |
| `TIT` | Tito (screen time, nudges) |
| `CLA` | Claudio (Claude) |
| `MAT` | Matteo (weather) |
| `AI` | AI layer |
| `SYN` | Sync and backup |
| `CAR` | Carmine (Garmin, later) |
| `AND` | Android (later) |

### 0.2 Keywords
**MUST** = required for the phase to be accepted. **SHOULD** = expected; may slip with a stated reason.
**MAY** = optional / nice to have.

### 0.3 Phase
Each requirement names the build phase it belongs to (`P1`–`P9`, see §17). A requirement is accepted when all
its acceptance criteria (AC) pass.

### 0.4 Assumptions
Values marked **[A]** are assumptions made by the spec author. They are reasonable defaults, listed again in
§19 for confirmation, and may be changed without changing the design.

---

## 1. Purpose and scope

### 1.1 Purpose
AlessandrOS is a personal, full-screen "operating system" application for one user (Alessandro). It is the
single place to plan time exactly, study, run software projects, launch games, read mail, see where time
actually went, and manage everything related to Claude. It nudges toward the plan, learns from what actually
happened, and never punishes.

### 1.2 Users
Exactly one user. No accounts, no multi-user, no sharing features.

### 1.3 Devices
| Device | Role | Phase |
|---|---|---|
| Main PC (Windows 11, desktop) | Full AlessandrOS, primary | P1 |
| Uni laptop (Windows) | Full AlessandrOS, synced | P1 |
| Android phone | Companion app: alarms, calendar, capture, phone screen time | P8 |
| Garmin watch | Via Carmine | P9 (separate project) |

### 1.4 Out of scope (this specification)
- Garmin watch apps (Connect IQ), watch alarms.
- Multi-user, collaboration, public sharing.
- Cloud storage of private data (ever).
- claude.ai (non-Code) chat management beyond read-only import.
- Obsidian Vault and arbitrary folders in Filippo (later).
- Detecting non-Steam game stores (Ubisoft, EA) (later).

### 1.5 Personas (named modules)
| Name | Module | Origin |
|---|---|---|
| Alessandro | Personal improvement: rituals, thoughts, suggestions, command bar | the user |
| Claudio | Everything Claude | Claude |
| Orazio | Calendar, goals, milestones, recurring tasks, plans, learning goals | *orario* |
| Umberto | Uni: Moodle, PDFs, notes, revision | Uni |
| Emilio | Email | e-mail |
| Fabio | Projects (Filippo lives under it for now) | chosen |
| Filippo | Obsidian-like file explorer and notes | file |
| Giacomo | Games | *giochi* |
| Tito | Screen time and nudges | *tempo* |
| Matteo | Weather | *meteo* |
| Carmine | Garmin / TrackLab (later) | Garmin |

---

## 2. Glossary

| Term | Meaning |
|---|---|
| **Block** | A time-bound calendar entry (start, end). Lecture, appointment, study, training, project, game, … |
| **Milestone** | A fixed date that matters (exam, race, deadline). Has a date, may have a time. |
| **Goal** | A long-term objective spanning weeks/months. Has a colour. Blocks and milestones can belong to it. |
| **Learning goal** | A goal outside university that yields weekly video recommendations. |
| **Recurring task** | A task with an interval (e.g. every 3 days), not placed at a time; shows remaining time; click resets. |
| **Plan** | A generated set of blocks toward a milestone/goal (study plan, training plan). |
| **Suggestion** | A proposed change (calendar or to-do) shown on a review card; applied only on accept. |
| **Review card** | UI element listing suggestions, each with accept ✓ / dismiss ✗. |
| **Ritual** | Morning screen, evening shutdown, weekly review. |
| **Command** | One line typed into the command bar (or received via mail-to-self). |
| **Evidence** | Data proving a block happened (Tito activity, TrackLab activity). |
| **Data folder** | `A:\Documents\AlessandrOS-data`; all personal data. |
| **Index** | Fast local database derived from the data folder; disposable, rebuildable. |
| **Private data** | Thoughts, reviews, schedule feedback, Tito activity, email contents, catch-up answers. |
| **On-plan / off-plan** | Whether current activity matches the current block. |

---

## 3. Business rules (always true)

| ID | Rule |
|---|---|
| **BR-01** | The calendar is **never changed by AI without explicit user approval.** Every AI-originated calendar change is a suggestion. Exception: none. |
| **BR-02** | **Private data never leaves the devices.** It is processed only by the local model. When a task needs Claude, the local model first produces a neutral summary containing no raw private text; only that summary is sent. |
| **BR-03** | **Nothing negative, ever.** No streaks that reset to zero, no red walls of overdue items, no guilt messages. Consistency is rewarded; gaps are acknowledged neutrally. |
| **BR-04** | **User data is plain files the user owns.** Everything the user creates or the app records about the user is stored as human-readable files in the data folder. The app MUST remain usable with only the data folder (index rebuildable). |
| **BR-05** | **Account passwords are never stored in the data folder or in logs.** Only in the app's secret store in userData, encrypted for the current Windows user with DPAPI (Electron safeStorage; replaces Windows Credential Manager, decided 2026-11-26, same protection); only tokens are kept where the protocol allows (Moodle). |
| **BR-06** | **`~/.claude` is read-only for AlessandrOS**, with exactly two exceptions: (a) the managed section of a `CLAUDE.md` written by decision nodes (FR-CLA-09), (b) hooks created from decision nodes after explicit confirmation (FR-CLA-11). |
| **BR-07** | **The user can always escape.** One hotkey always hides AlessandrOS to the tray, in every state. |
| **BR-08** | **Never interrupt a game or a scheduled game block.** No nudges, no full-screen prompts, no ritual pop-ups while a full-screen game runs or a game block is active. |
| **BR-09** | **Every AI suggestion is explainable**: each suggestion shows a one-line reason ("you wrote: …", "rain forecast 18:00", "block skipped twice"). |
| **BR-10** | **Rituals are skippable without consequence.** Skipping one never blocks, degrades or nags the next. |
| **BR-11** | **Deletions are recoverable.** Deleting an item moves it to a trash folder inside the data folder; trash is emptied only by explicit user action. |
| **BR-12** | **Claude usage is on the existing Claude Pro login** (Claude Code CLI). No paid API key is required for any feature. |

---

## 4. System and shell (`SYS`)

| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-SYS-01 | The app runs as a full-screen Electron application on Windows (main PC and laptop). | P1 | MUST |
| FR-SYS-02 | The app starts automatically with Windows and opens full-screen. Autostart can be turned off in settings. | P1 | MUST |
| FR-SYS-03 | A tray icon is always present while the app runs (incl. when hidden). Tray menu: Show, Command bar, Pause Tito, Quit. | P1 | MUST |
| FR-SYS-04 | **Escape hotkey** hides the app to the tray from any state (BR-07). Default **Win+Esc [A]**, configurable. | P1 | MUST |
| FR-SYS-05 | Home screen shows: greeting, today's blocks, next block with countdown, Matteo's weather, important mail count (P3+), goal progress, launcher entries for each persona. | P1 | MUST |
| FR-SYS-06 | Navigation between personas from the home screen and via keyboard (number keys / command bar). | P1 | MUST |
| FR-SYS-07 | **Global search** across thoughts, notes, commands, calendar items, STATUS files, PDF notes, chats (as modules arrive). Opens via hotkey and command bar. | P2 | SHOULD |
| FR-SYS-08 | Settings screen: autostart, hotkeys, data folder path (read-only display), backup settings, accounts, AI providers, Tito exclude list, nudge settings, Matteo location. | P1 | MUST |
| FR-SYS-09 | Notifications use native Windows notifications. | P1 | MUST |
| FR-SYS-10 | UI language: **English** (confirmed), with Italian persona names and Italian greetings (Buongiorno / Buonasera). | P1 | MUST |
| FR-SYS-11 | **Right-click menu everywhere** (added 2026-11-27): a right-click (or the Menu key / Shift+F10) opens a menu whose items depend on what is under the cursor: the screen's own actions for that item (e.g. a calendar block, FR-ORA-50), else generic ones (copy for selected text; cut/copy/paste/select all in fields; open/copy for links; Go to Home). Fully keyboard-operable; closes on Escape, outside click, scroll or navigation. | P1 | MUST |
| FR-SYS-12 | **"Ask Claudio about this"** is always the last item of the right-click menu. It captures what the user is looking at (screen name, the right-clicked item, selected text, the visible text of the screen) and opens a dialog with an optional question and a choice made each time: **Summarise on this PC** (local model, nothing leaves the PC) or **Ask Claude** (Claude receives only the local model's neutral summary, FR-AI-05). The dialog shows what will be read. Unavailable providers give a calm note (FR-AI-08). | P1 | MUST |

**AC (P1):** after a reboot the app is full-screen within 10 s of desktop appearing; Win+Esc hides it from the
morning screen, the calendar and a modal dialog; tray "Show" restores the previous screen.

---

## 5. Alessandro: personal improvement (`AL`)

### 5.1 Morning screen
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-AL-01 | On the first app open of a day after **04:00 [A]**, the morning screen is shown once. It can be reopened from home. | P1 | MUST |
| FR-AL-02 | Section **Yesterday**: planned time vs. done time; list of blocks with status (done / auto-done / skipped / partly); top 3 places time went instead (from Tito); one-line likely reason (local model). | P1 | MUST |
| FR-AL-03 | Section **3 thoughts**: three free-text fields. Saving with 1–3 filled is allowed; 0 is allowed (skip). | P1 | MUST |
| FR-AL-04 | Section **Suggestions**: review card with suggestions derived from today's thoughts, yesterday's review, weather and missed blocks. Types: calendar change, new block, project to-do, recurring-task reset. Each accept/dismiss in one click. | P1 | MUST |
| FR-AL-05 | Section **Today**: today's blocks, milestones within 14 days **[A]**, weather. | P1 | MUST |
| FR-AL-06 | Thoughts are stored permanently, one Markdown file per day, and browsable by date (and in Filippo). | P1 | MUST |
| FR-AL-07 | Accepting a calendar suggestion applies it immediately; dismissing records the dismissal (used as feedback for future suggestions). | P1 | MUST |

### 5.2 Evening shutdown
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-AL-10 | Evening shutdown is offered at **21:30 [A]** (configurable) via notification, or manually. | P1 | MUST |
| FR-AL-11 | Shows today's blocks pre-ticked from evidence; user corrects with one click each. | P1 | MUST |
| FR-AL-12 | Shows tomorrow's first blocks and first fixed appointment. | P1 | MUST |
| FR-AL-13 | Alarm line: P1–P7 shows "set your phone alarm for HH:MM" (suggested wake time from tomorrow's first block minus **60 min [A]**); P8+ confirms the phone alarm. | P1 / P8 | MUST |

### 5.3 Weekly review
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-AL-20 | Weekly review appears as a recurring block in Orazio, **Sunday 18:00 [A]**, 10 min. | P1 | MUST |
| FR-AL-21 | Shows: progress per goal (time spent vs planned, milestones approaching, predicted times for athletic goals), what kept slipping, learning videos watched, consistency summary. | P1 (basic) / P7 (full) | MUST |
| FR-AL-22 | Produces a re-plan of the coming week as a review card (BR-01). | P7 | MUST |
| FR-AL-23 | The weekly recap is visually rich (designed as a highlight of the week, not a table). | P1 | SHOULD |

### 5.4 Catch-up and rewards
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-AL-30 | If the app was not opened / no ritual done for **≥ 2 days [A]**, the next open shows the **catch-up screen** instead of the morning screen. | P1 | MUST |
| FR-AL-31 | Catch-up acknowledges the gap neutrally ("You were away 6 days"), and asks optionally, in one line, what happened (answer is private data). | P1 | MUST |
| FR-AL-32 | Catch-up offers exactly two choices: **Lighter re-plan** (suggestions to reschedule what still matters, drop the rest) or **Fresh start** (all missed blocks archived as missed, nothing carried over). | P1 | MUST |
| FR-AL-33 | Missed items are never shown as an overdue list on any screen (BR-03). | P1 | MUST |
| FR-AL-34 | Consistency is shown positively ("kept it up 12 of the last 14 days"), with small celebrations at **randomised, unpredictable moments** (not fixed thresholds), weighted toward sustained consistency and real achievements (goal progress, plan completed, PR); never announced in advance. | P1 | MUST |

### 5.5 Command bar and capture
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-AL-40 | Global hotkey opens the command bar over any app. Default **Ctrl+Alt+Space [A]**. | P1 | MUST |
| FR-AL-41 | Free text is interpreted into an action: create block, create milestone, create recurring task, add thought, add to-do to project, open app/project/game, add material to Umberto, search. | P1 | MUST |
| FR-AL-42 | If interpretation is uncertain, show the interpreted action for confirmation before executing; simple unambiguous actions (open X) execute directly. | P1 | MUST |
| FR-AL-43 | Every command is saved as a note in the data folder (raw text, timestamp, interpreted action, result). | P1 | MUST |
| FR-AL-44 | **Mail-to-self capture:** a mail from the user's own address with `[AOS]` in the subject is treated as a command when Emilio fetches it. | P3 | SHOULD |
| FR-AL-45 | Parsing private commands (thoughts) uses the local model; other commands may use either (§13). | P1 | MUST |

**AC (§5):** morning screen completed in ≤ 3 min by a user typing 3 short thoughts and handling 3 suggestions;
evening ≤ 1 min; weekly ≤ 10 min (NFR-USE-01). A 6-day gap shows the catch-up screen with the two choices and no
overdue list.

---

## 6. Orazio: calendar, goals, plans (`ORA`)

### 6.1 Calendar core
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-ORA-01 | Views: day, week, month, semester/year (goals and milestones only). Week starts Monday. Time zone Europe/Vienna. Shown hours, weekends and hour height are preferences (FR-ORA-57). | P1 | MUST |
| FR-ORA-02 | Create a block by drag on the grid, by command bar, or by form. Move/resize by drag. | P1 | MUST |
| FR-ORA-03 | Blocks support recurrence (daily, weekly on chosen days, every N days/weeks, until date / count). Editing one occurrence vs. series. | P1 | MUST |
| FR-ORA-04 | Block fields: title, start, end, goal (optional), type (lecture, study, training, project, game, appointment, other), linked item (PDF, project, game), notes, location, outdoor flag, source (manual / CIS / SOGo / plan). | P1 | MUST |
| FR-ORA-05 | **Goal colours:** a block belonging to a goal is drawn in the goal's colour; others neutral. | P1 | MUST |
| FR-ORA-06 | **Milestones** are shown on all views; the year view shows them on a timeline with goals as spans. | P1 | MUST |
| FR-ORA-07 | **Goals** have: title, colour, start, target date (optional), type (study, athletic, learning, project, personal), target value (optional, e.g. half marathon < 1:45:00), linked milestones. | P1 | MUST |
| FR-ORA-08 | **Goal progress** is shown on the goal and on home: time spent vs planned; for athletic goals a **predicted time** trend vs target (P7, from TrackLab). | P1 / P7 | MUST |
| FR-ORA-09 | **Recurring tasks:** title, interval (hours/days/weeks), last reset; shows time remaining (or "due"); one click resets. Not placed in the time grid; shown in a side list and on home. | P1 | MUST |
| FR-ORA-10 | When a recurring task becomes due, a single notification is sent; no repeated reminders [A]. | P1 | SHOULD |
| FR-ORA-11 | **Schedule feedback:** the user can attach feedback to an event or to the schedule in general ("8:00 runs are too early"). Stored as private data; summarised (BR-02) and used by all planning. | P1 | MUST |
| FR-ORA-12 | **Missed blocks** (no evidence, not ticked) produce a re-plan suggestion with a new slot (BR-01), unless the user chose Fresh start. | P1 | MUST |
| FR-ORA-13 | **Blocks launch things:** at block start (notification click or auto if app focused [A]) open the linked item: study → Umberto at last PDF+page; project → start project + open site; game → launch game. | P4 | MUST |
| FR-ORA-14 | Undo for the last 20 calendar edits [A]. | P1 | SHOULD |
| FR-ORA-15 | **Routine and constraints**, entered by the user in Orazio: sleep window (per weekday), meals, commute, work hours, and any other recurring unavailable times. Shown as a faint background layer on the calendar. | P1 | MUST |
| FR-ORA-16 | All planning and suggestions (plans, re-plans, missed-block slots, catch-up) **never place blocks inside constraints** unless the user drags them there; the wake-time line (FR-AL-13) uses the sleep window. | P1 | MUST |
| FR-ORA-18 | **Everything can be entered in the UI:** lectures (with weekly recurrence for a semester), exams (as milestones), appointments and any other entry can be added by hand (form, drag on the grid, command bar), without any import. In P1 this is the only way the calendar is filled; imports (FR-ORA-20..23) add on top from P2. | P1 | MUST |
| FR-ORA-19 | **Tasks drag into the calendar:** a recurring task has an optional duration. Dragging it from the Tasks panel onto the week/day grid creates a block of that duration (default 30 min) at the drop time, titled like the task, linked to it (`taskId`). Marking that block done (or its evidence) resets the task's countdown. Keyboard alternative: "Schedule" on the task → pick a slot. | P1 | MUST |
| FR-ORA-20 | **Task groups:** tasks can belong to a group (free text with suggestions from existing groups, e.g. Home, Uni, Car). The Tasks panel groups them, collapsible, with the group's count of due tasks. | P1 | MUST |
| FR-ORA-21 | **Away freezes a group:** a block can say "I am away from" one or more groups (e.g. a trip: away from Home). While such a block runs, tasks of those groups are **frozen**: their countdown pauses (the away time is not counted), they are never shown as due, never notified and never suggested, and dropping them onto the calendar inside an away block is refused with a calm note. After the block the countdown resumes where it paused. | P1 | MUST |
| FR-ORA-17 | **Reservations from mail:** reservations and bookings detected by Emilio (FR-EMI-11) appear as calendar suggestions with title, date/time, location and a link to the mail; one click adds them (BR-01). Changes and cancellations of a known reservation produce update/remove suggestions. | P3 | MUST |

### 6.2 CIS and SOGo
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-ORA-20 | Import the CIS timetable from its exported calendar file (`.ics`) via drag-and-drop or file picker. | P2 | MUST |
| FR-ORA-21 | Re-importing a newer CIS file updates existing lectures (match by UID), adds new, marks removed ones as cancelled; manual edits on imported blocks are preserved where they don't conflict [A]. | P2 | MUST |
| FR-ORA-22 | Sync the FHTW SOGo calendar via CalDAV (read). Interval: every **60 min** while online, plus on app start and manual sync. | P2 | MUST |
| FR-ORA-23 | **Exam detection:** calendar entries recognised as exams (title/category keywords, e.g. "Prüfung", "Exam", "Klausur" [A]) become milestones automatically, and the app suggests creating a study plan. | P2 (milestone) / P7 (plan) | MUST |
| FR-ORA-24 | CIS change mails detected by Emilio become calendar suggestions (FR-EMI-07). | P3 | MUST |

### 6.3 Plans
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-ORA-30 | Creating a milestone with a goal (or accepting the suggestion from FR-ORA-23) offers to generate a plan. | P7 | MUST |
| FR-ORA-31 | **Study plan** inputs: exam date, course material (Umberto), free slots, schedule feedback summary, past completion rates. Output: study blocks in the goal colour, including spaced revision blocks. | P7 | MUST |
| FR-ORA-32 | **Training plan** inputs: race date, target time, TrackLab history (volume, paces, recent load), free slots, feedback summary. Output: training blocks (type, distance/duration, intensity) in goal colour. | P7 | MUST |
| FR-ORA-33 | Plans are shown as a preview (calendar overlay) and applied only on accept (BR-01). Partial accept allowed. | P7 | MUST |
| FR-ORA-34 | Plans adapt: missed or moved plan blocks trigger a re-plan suggestion of the remaining plan. | P7 | MUST |
| FR-ORA-35 | **Predicted race time** for athletic goals computed from TrackLab data, updated after each new activity, plotted weekly against the target. | P7 | MUST |

### 6.4 Personal learning goals
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-ORA-40 | A learning goal is created from free text ("get better at organic chemistry") with a weekly video count (default 2). | P7 | MUST |
| FR-ORA-41 | Weekly, Claude (web search) recommends videos for the goal and neighbouring domains; each with title, channel, length, link, one-line why. | P7 | MUST |
| FR-ORA-42 | Shown as a **weekly list** (not calendar blocks) on the goal and on home. Unwatched videos carry over. | P7 | MUST |
| FR-ORA-43 | Per-video feedback: watched / too easy / too hard / not useful. Feedback steers the next week's picks. | P7 | MUST |
| FR-ORA-44 | Weekly review shows videos watched per learning goal. | P7 | SHOULD |

### 6.5 Calendar quality of life (added 2026-11-27)
Researched from public docs of Google Calendar, Outlook, Apple Calendar, Fantastical, Notion Calendar, Amie, Sunsama
and Akiflow; all approved by the user. Every change below is applied directly and is undoable (FR-ORA-14).

| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-ORA-50 | **Block right-click menu:** Edit, Duplicate, Copy, Copy to (tomorrow, next week), Change time (±15 min, ±1 h, tomorrow, next week), Change length (15 min to 3 h), Status (planned/done/skipped), Goal, Type, Feedback on this, Delete. Empty slot: New block here, Paste here, Quick add at this time, Go to this day, Keyboard shortcuts. Day header, milestone and task rows have their own short menus. Status changes on an occurrence of a series affect that occurrence only; other edits ask this one / whole series (FR-ORA-03). | P1 | MUST |
| FR-ORA-51 | **Delete is instant** (no confirmation) and followed by an **undo toast**; every calendar edit shows a toast naming it ("Moved “Run 8 km” · Undo") for a few seconds. Deleted files still go to trash (BR-11). | P1 | MUST |
| FR-ORA-52 | **Keyboard shortcuts** in Orazio (ignored while typing): T today, J/← previous, K/→ next, D/W/M/Y views, N new block, Q or / quick add, G go to date, E/Enter edit, Delete delete, Ctrl+D duplicate, Ctrl+C / Ctrl+V copy and paste a block, Esc clear/close, ? cheat sheet; plus the existing Ctrl+Z/Y, Alt+arrows move, Shift+Alt+arrows resize. | P1 | MUST |
| FR-ORA-53 | **Quick add** box in Orazio: free text parsed by the fast command parser (no model) with a live preview before Enter; a missing end uses the default length of the block's type (study/lecture/project 90 min, others 60 min). Not understood → the editor opens with the text as title. | P1 | MUST |
| FR-ORA-54 | **Direct manipulation:** resize from the top and bottom edges; Alt+drag copies a block; the drag ghost shows time range and duration; Shift while dragging snaps to 5 min; a round tick on each block toggles done. | P1 | MUST |
| FR-ORA-55 | **Multi-select:** Ctrl/Shift+click selects several blocks; move (drag or menu), mark done, change goal, duplicate or delete them together as one undo step. Bulk edits on series occurrences affect only those occurrences. | P1 | MUST |
| FR-ORA-56 | **Overview aids:** hover card on a block (time, duration, goal, type, location, status, start of the notes); planned hours per day in the day header; a collapsible mini month in the side panel (busy dots, visible range, click to jump); a Go to date dialog that also takes text ("next friday"); the editor notes overlaps calmly. | P1 | MUST |
| FR-ORA-57 | **View preferences** (amends FR-ORA-01): day start hour (default 06:00) and end hour (default 24:00), show weekends on/off (off = Mon–Fri week view), hour height (compact/normal/roomy). Stored in settings. Blocks outside the shown hours are marked at the column edge ("1 earlier"), never hidden silently. | P1 | MUST |
| FR-ORA-58 | **Vacations and all-day entries:** select a range of days (drag across the day headers in week/day view or across days in month view; Shift+click extends) and right-click → **Add vacation…** or **Add all-day event…**. A quick dialog opens at once: name, from/to dates (editable), location, notes, goal, away from (task groups, FR-ORA-21) and **Blocks planning** (default on for a vacation, off for an all-day event). Stored as a block with `allDay: true` (and `free: true` when it does not block planning); shown as a named bar across its days, never in the timed grid. A vacation that blocks planning counts as unavailable time for all planning (FR-ORA-16). Existing blocks in the range stay as they are, with a calm note. Click or right-click the bar to edit, rename, toggle Blocks planning or delete (undoable). | P1 | MUST |

---

## 7. Umberto: uni (`UMB`)

| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-UMB-01 | Sign in to `moodle.technikum-wien.at` using the Moodle mobile web service (user enters credentials once; only the token is stored, BR-05). | P2 | MUST |
| FR-UMB-02 | List enrolled courses of the current semester; show past semesters on demand. | P2 | MUST |
| FR-UMB-03 | Download course files (PDF first; other types listed with "open externally") into the data folder, organised by semester/course. | P2 | MUST |
| FR-UMB-04 | Sync interval: on app start and every **6 h**; manual "sync now". | P2 | MUST |
| FR-UMB-05 | **PDF reader** with page navigation, zoom, search, table of contents (from PDF outline when present), remembered last position per file. | P2 | MUST |
| FR-UMB-06 | **Section notes:** notes are attached to a page or a text selection and shown next to it in a side column. Markdown. | P2 | MUST |
| FR-UMB-07 | Notes are stored as Markdown in the data folder, one file per PDF, with page/selection anchors; viewable in Filippo. | P2 | MUST |
| FR-UMB-08 | **Add material at will:** user can add own PDFs/files to any course or to a custom collection. | P2 | MUST |
| FR-UMB-09 | **Moodle watcher:** new files, assignments and deadlines produce: (a) a notification, (b) milestones in Orazio for deadlines (auto-created, since they are facts, not AI changes [A]). | P2 | MUST |
| FR-UMB-10 | **Revision:** generate quiz questions (Q/A and multiple choice) from the user's notes and the PDF sections they belong to. | P7 | MUST |
| FR-UMB-11 | Spaced repetition: answered questions are rescheduled (e.g. SM-2-like intervals); review sessions before an exam are suggested as blocks in Orazio. | P7 | MUST |
| FR-UMB-12 | Evidence: time spent with a PDF open in Umberto during a study block counts as evidence for that block (Tito). | P2 | MUST |

---

## 8. Emilio: email (`EMI`)

| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-EMI-01 | Accounts: Gmail and FHTW SOGo (IMAP). Credentials in the encrypted secret store (BR-05). Gmail via app password over IMAP [A] (OAuth as fallback). | P3 | MUST |
| FR-EMI-02 | Fetch new mail every **30 min** while online (plus on app start and manual); read-only (never sends, never deletes, never marks read [A]). | P3 | MUST |
| FR-EMI-03 | Each new mail is summarised in one line and classified by the **local model**: Important / Normal / Low (BR-02). | P3 | MUST |
| FR-EMI-04 | Home and morning screens show "look at this": important mails with sender, one-line summary, why it's important; click opens the mail in its webmail. | P3 | MUST |
| FR-EMI-05 | User can mark a classification wrong; corrections are stored and used to improve classification (rules + examples). | P3 | MUST |
| FR-EMI-06 | User-defined rules: always important (sender/domain/keyword), never important. | P3 | SHOULD |
| FR-EMI-07 | Mails announcing timetable changes are detected and turned into calendar suggestions (BR-01). | P3 | MUST |
| FR-EMI-08 | Mails containing deadlines/dates may produce milestone suggestions. | P3 | SHOULD |
| FR-EMI-09 | Mail-to-self `[AOS]` commands (FR-AL-44). | P3 | SHOULD |
| FR-EMI-11 | **Reservation detection** (local model): restaurant, travel (train, flight, hotel), tickets/events, appointments (doctor, hairdresser, …). Extracts title, start/end, location, provider; detects changes and cancellations of earlier reservations. Feeds FR-ORA-17. | P3 | MUST |
| FR-EMI-10 | Mail contents are not stored in full in the data folder; only summary, classification, sender, subject, date, message ID [A]. | P3 | MUST |

---

## 9. Fabio: projects (`FAB`) and Filippo: files (`FIL`)

### 9.1 Fabio
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-FAB-01 | User adds a project by choosing its folder. Fields: name, folder, website URL (local or online), start command (optional), editor. No automatic scanning. | P4 | MUST |
| FR-FAB-02 | Project card: name, running status dot, goal (from STATUS.md), open to-dos count, time spent this week, last touched. | P4 | MUST |
| FR-FAB-03 | Click card → if start command set and not running: start it, wait until the URL answers (timeout **60 s [A]**), open the site. Else open the site directly. | P4 | MUST |
| FR-FAB-04 | Running status: URL answers → green; else grey. Start/stop buttons for projects with a start command. | P4 | MUST |
| FR-FAB-05 | Dashboard: goal, to-dos, open items, recent progress (all from STATUS.md), time spent (Tito, per day/week), last touched (latest file change), quick actions (open folder, open in editor, start Claude here), project chats (FR-CLA-20), Filippo view. | P4 | MUST |
| FR-FAB-06 | **"Update status" button** runs Claude Code in the project folder with a fixed prompt: read the repo and past Claude chats for this project; write/update `STATUS.md` with sections Goal, To-dos, Open, Recent progress, Last updated. Shows progress; result visible when done. | P4 | MUST |
| FR-FAB-07 | `STATUS.md` format is fixed (template in §14.4) so the dashboard parses it reliably. | P4 | MUST |
| FR-FAB-08 | Project to-dos accepted from suggestions (FR-AL-04) are appended to the project's STATUS.md To-dos. | P4 | MUST |
| FR-FAB-09 | Time spent per project: Tito attributes activity to a project when the active window is the project's folder in the editor, its terminal, or its website [A]. | P5 | MUST |

### 9.2 Filippo
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-FIL-01 | Scope: the data folder plus every project folder registered in Fabio. Reached from Fabio (and from Alessandro for the data folder). | P4 | MUST |
| FR-FIL-02 | Folder tree, open/edit Markdown in place (live preview), create/rename/move/delete (BR-11) files and folders. | P4 | MUST |
| FR-FIL-03 | `[[wiki links]]` between notes with autocomplete; backlinks panel. | P4 | MUST |
| FR-FIL-04 | Graph view of note links (data folder; per project). | P4 | SHOULD |
| FR-FIL-05 | Search (shared with global search). | P4 | MUST |
| FR-FIL-06 | Non-Markdown files open with the system default app; PDFs open in Umberto's reader. | P4 | SHOULD |
| FR-FIL-07 | Ignore lists: `node_modules`, `.git`, `.venv`, build outputs hidden by default [A]. | P4 | MUST |

---

## 10. Giacomo: games (`GIA`)

| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-GIA-01 | Detect installed Steam games: read Steam path from `HKCU\Software\Valve\Steam`, libraries from `libraryfolders.vdf`, games from `appmanifest_*.acf`. | P4 | MUST |
| FR-GIA-02 | Rescan on app start and when Giacomo opens; new installs/uninstalls reflected. | P4 | MUST |
| FR-GIA-03 | Launch Steam games via `steam://rungameid/<appid>`. | P4 | MUST |
| FR-GIA-04 | Cover art from Steam's local library cache; fallback to a generated tile. | P4 | MUST |
| FR-GIA-05 | Add non-Steam games manually (.exe path, name, optional cover image). | P4 | MUST |
| FR-GIA-06 | Show playtime per game (Tito). | P5 | SHOULD |
| FR-GIA-07 | Game blocks in Orazio can be linked to a game (launches at block start, FR-ORA-13). | P4 | SHOULD |

---

## 11. Tito: screen time and nudges (`TIT`)

| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-TIT-01 | Record the foreground window (process name, window title, start, end) on each PC, sampled every **5 s [A]**; idle (no input ≥ **3 min [A]**) recorded as idle. | P1 | MUST |
| FR-TIT-02 | Recording runs whenever the user is logged in, independent of the AlessandrOS window (tray process). | P1 | MUST |
| FR-TIT-03 | Exclude list (process names / title patterns) whose titles are never recorded (only "excluded" + duration). Pause recording from tray (shown clearly while paused). | P1 | MUST |
| FR-TIT-04 | Activities are categorised: per app, per website (browser title → domain where possible), per project (FR-FAB-09), per game. User can recategorise. | P5 | MUST |
| FR-TIT-05 | Screen time views: today, week; per app/category/project; per device; combined across devices. | P5 | MUST |
| FR-TIT-06 | **On-plan check:** during a block, activity is compared to what the block allows (block type + linked item + user-set allowed apps per type [A]). | P5 | MUST |
| FR-TIT-07 | **Nudges escalate:** off-plan ≥ **5 min [A]** → notification; still off-plan **10 min [A]** later → full-screen reminder that must be dismissed (one click). No blocking of apps. | P5 | MUST |
| FR-TIT-08 | No nudges during games, game blocks, full-screen apps, or when no block is active (BR-08). Nudges can be snoozed for a block. | P5 | MUST |
| FR-TIT-09 | **Evidence:** matching activity during a block marks it auto-done (≥ **60 % [A]** of block time on-plan) or partly done. | P1 (basic) / P5 | MUST |
| FR-TIT-10 | Tito data feeds yesterday's review, project time and game playtime. | P1 | MUST |
| FR-TIT-11 | Retention: raw samples **90 days [A]**, then aggregated per hour per activity, kept forever. | P5 | SHOULD |
| FR-TIT-12 | Phone screen time (Android usage stats) merged in P8. | P8 | MUST |

---

## 12. Claudio: everything Claude (`CLA`)

### 12.1 Launch and usage
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-CLA-01 | Start Claude Code in any project folder (new terminal window) from Claudio and from Fabio. | P4 | MUST |
| FR-CLA-02 | **Usage:** token usage per day, per project and per chat, read from local session files; usage caused by AlessandrOS background tasks shown separately. | P6 | MUST |
| FR-CLA-03 | **Skills and agents browser:** list all installed skills (user, project, plugin) and sub-agents with name, description, source, and "when it triggers" (its description). | P6 | MUST |

### 12.2 Instructions graph
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-CLA-05 | Graph of the Claude setup: nodes for CLAUDE.md files (global, project), rules within them, skills, sub-agents, hooks, decision nodes. | P6 | MUST |
| FR-CLA-06 | Edges show triggers/references (e.g. CLAUDE.md rule → skill; skill → skill it invokes). Two styles: dashed = Claude decides (description-based), solid = always (hooks). | P6 | MUST |
| FR-CLA-07 | Project switcher: Global view, or Global + a project's nodes (project-only nodes marked). | P6 | MUST |
| FR-CLA-08 | Create a **decision node**: condition (when) + action (do) + scope (global default, or a chosen project). | P6 | MUST |
| FR-CLA-09 | Decision nodes are written as plain-English rules into a managed section of the scope's CLAUDE.md, delimited by markers; text outside the markers is never modified (BR-06). | P6 | MUST |
| FR-CLA-10 | Graph layout (node positions) stored in the data folder, not in CLAUDE.md. | P6 | MUST |
| FR-CLA-11 | Where a decision node is deterministic (e.g. "before any `git push`"), offer converting it to a real hook; written to settings only after explicit confirmation showing the exact change. | P6 | SHOULD |
| FR-CLA-12 | **"What would happen?" mode:** user types a task; the graph highlights the likely path (rules, skills, agents, hooks) with a short explanation. Generated by Claude from the current setup. | P6 | MUST |
| FR-CLA-13 | External edits to CLAUDE.md / skills are detected and the graph refreshes. | P6 | MUST |

### 12.3 Chats
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-CLA-20 | List every Claude Code session from `~/.claude/projects/*/*.jsonl` (CLI and desktop). | P4 | MUST |
| FR-CLA-21 | Group automatically by project; sessions from worktree folders are folded into their parent project. | P4 | MUST |
| FR-CLA-22 | Each chat gets a generated title and 2-line summary (cached; regenerated only when the chat changes). | P4 | MUST |
| FR-CLA-23 | User folders: drag chats into custom folders; a chat can be in one folder [A]. | P4 | MUST |
| FR-CLA-24 | One click resumes the chat in Claude Code (`claude --resume <id>` in the right folder). | P4 | MUST |
| FR-CLA-25 | Search across chat titles, summaries and content. | P4 | MUST |
| FR-CLA-26 | Reachable from Claudio (all chats) and from each Fabio project (that project's chats). | P4 | MUST |
| FR-CLA-27 | Organisation (folders, titles, summaries) stored in the data folder; session files never modified (BR-06). | P4 | MUST |
| FR-CLA-28 | Read-only import of a claude.ai data export. | later | MAY |

---

## 13. AI layer (`AI`)

| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-AI-01 | All AI calls go through one AI layer. Each task type declares its provider: `local` or `claude`. | P1 | MUST |
| FR-AI-02 | **Local provider:** Ollama on each PC, a ~7–8B instruct model in 4-bit (fits GTX 1060 6 GB). Model configurable. | P1 | MUST |
| FR-AI-03 | **Claude provider:** Claude Code CLI in headless mode with the user's Pro login (BR-12). | P1 | MUST |
| FR-AI-04 | Routing table (default): | P1 | MUST |

| Task | Provider |
|---|---|
| Thoughts → suggestions, yesterday's reason, catch-up answer, schedule-feedback summary | local |
| Mail summary + classification, CIS-change detection | local |
| Tito categorisation | local |
| Command bar parsing | local (claude allowed for non-private commands) |
| Study/training plans, weekly re-plan | claude, with private input reduced to neutral summary by local first |
| Video recommendations (web search) | claude |
| Quiz generation from notes/PDFs | claude |
| STATUS.md updates, chat titles/summaries, "what would happen?" | claude |
| "Ask Claudio about this": Summarise on this PC (FR-SYS-12) | local |
| "Ask Claudio about this": Ask Claude (FR-SYS-12); the screen text is private input, so Claude gets only the neutral summary | claude, with private input reduced to neutral summary by local first |

| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-AI-05 | **Privacy gate:** any task routed to Claude whose inputs include private data MUST receive only the local model's neutral summary; the gate is enforced in code, not by convention (BR-02). | P1 | MUST |
| FR-AI-06 | Background Claude tasks are batched and scheduled (e.g. weekly re-plan Sunday, chat summaries nightly) and can be paused. | P1 | MUST |
| FR-AI-07 | Every AI call is logged (task, provider, duration, success; for Claude: token usage) without logging private content. | P1 | MUST |
| FR-AI-08 | If a provider is unavailable (Ollama not running, Claude limit reached, offline), the feature degrades gracefully: queued and retried later, with a visible but calm status. | P1 | MUST |

---

## 14. Data (`DR`)

### 14.1 Storage
| ID | Requirement |
|---|---|
| DR-01 | All user data lives in `A:\Documents\AlessandrOS-data` (path configurable per device). |
| DR-02 | Every entity is a Markdown file with YAML frontmatter (BR-04). Entities: block, milestone, goal, recurring task, thought (per day), review (daily, weekly, catch-up), feedback, command, suggestion log, learning-goal video list, PDF notes, quiz cards, project registry, game registry, chat organisation, settings. |
| DR-03 | Each entity has a stable ID (`id:` in frontmatter, ULID [A]), `created`, `updated`, `device`. |
| DR-04 | The index (SQLite [A]) lives outside the data folder (per device, e.g. `%LOCALAPPDATA%\AlessandrOS`) and is rebuildable from the files; a "rebuild index" action exists. |
| DR-05 | The app watches the data folder and re-indexes changed files (edits in Filippo, Obsidian or another device via sync). |
| DR-06 | Tito raw data is stored as daily files per device (e.g. JSONL/CSV) inside the data folder [A], aggregated files kept forever. |
| DR-07 | Downloaded Moodle files live in the data folder under `uni/<semester>/<course>/`. |
| DR-08 | Trash: `_trash/` inside the data folder (BR-11). |
| DR-09 | Secrets (passwords, tokens) never in the data folder (BR-05). |

### 14.2 Folder layout [A]
```
AlessandrOS-data/
  calendar/blocks/  calendar/milestones/  calendar/recurring/
  goals/
  alessandro/thoughts/  alessandro/reviews/  alessandro/feedback/  alessandro/commands/
  uni/<semester>/<course>/  uni/notes/  uni/quiz/
  projects/registry.md
  games/registry.md
  claudio/chats/  claudio/graph-layout.json
  tito/<device>/
  learning/
  settings/
  _trash/
```

### 14.3 Example entity
```markdown
---
id: 01JDXK2V8M3QZ7R5T9WBN4C6HA
type: block
title: Run 8 km easy
start: 2026-12-01T07:00+01:00
end: 2026-12-01T07:50+01:00
goal: half-marathon-2027
kind: training
outdoor: true
source: plan
status: planned
created: 2026-11-26T10:12+01:00
updated: 2026-11-26T10:12+01:00
device: main-pc
---
Zone 2, flat route.
```

### 14.4 STATUS.md template (Fabio)
```markdown
# <Project name>: Status
Last updated: <date> by AlessandrOS

## Goal
## To-dos
- [ ] ...
## Open
## Recent progress
```

---

## 15. Integrations (`IR`)

| ID | System | Method | Verified |
|---|---|---|---|
| IR-01 | FHTW CIS | `.ics` file import (one-time export) | user-confirmed |
| IR-02 | FHTW SOGo calendar | CalDAV, `https://sogo.technikum-wien.at/SOGo/dav/` | endpoint answers 401 (login needed), 2026-11-26 |
| IR-03 | FHTW SOGo mail | IMAP | MX found; IMAP host to confirm at first login |
| IR-04 | FHTW Moodle | Moodle mobile web service (`login/token.php`, REST) | web services + mobile enabled, 2026-11-26 |
| IR-05 | Gmail | IMAP + app password (OAuth fallback) | not verified |
| IR-06 | Open-Meteo | HTTPS, no key; Vienna 48.21, 16.37 | not verified (public service) |
| IR-07 | Steam | local files + `steam://` | verified locally, 3 libraries |
| IR-08 | TrackLab | read its local data (`Garmin Project/data`) or its local API | TrackLab present |
| IR-09 | Claude Code | CLI headless, Pro login; `~/.claude` files | 107 sessions found |
| IR-10 | Ollama | local HTTP API | not installed yet |
| IR-11 | Syncthing | external app syncing the data folder | not installed yet |

---

## 16. Non-functional requirements (`NFR`)

### Usability
| ID | Requirement |
|---|---|
| NFR-USE-01 | Ritual time budgets (hard): morning ≤ 3 min, evening ≤ 1 min, weekly ≤ 10 min, catch-up ≤ 2 min [A]. |
| NFR-USE-02 | Any calendar entry can be created in ≤ 5 s via command bar, ≤ 3 clicks via grid. |
| NFR-USE-03 | Everything reachable by keyboard; every screen has a visible way back to home. |
| NFR-USE-04 | Tone of all texts: warm, neutral, never guilt (BR-03). |
| NFR-USE-05 | Visual direction: over the top (to be designed; not yet specified). Must still pass contrast and legibility checks. |

### Performance
| ID | Requirement |
|---|---|
| NFR-PERF-01 | Cold start to usable home screen ≤ 5 s on the main PC [A]. |
| NFR-PERF-02 | Screen switches ≤ 200 ms; calendar drag at 60 fps for a week with 100 blocks. |
| NFR-PERF-03 | Command bar opens ≤ 150 ms after hotkey. |
| NFR-PERF-04 | Tito background CPU < 1 %, RAM < 100 MB [A]. |
| NFR-PERF-05 | Index rebuild of 5 years of data ≤ 60 s [A]. |
| NFR-PERF-06 | AI work never blocks the UI; long tasks show progress and run in the background. |

### Privacy and security
| ID | Requirement |
|---|---|
| NFR-SEC-01 | BR-02 enforced by the AI layer's privacy gate; automated test proves private fields never reach the Claude provider. |
| NFR-SEC-02 | Credentials only in the DPAPI-encrypted secret store in userData (BR-05). |
| NFR-SEC-03 | Local server for future phone sync binds to LAN/Tailscale only, requires pairing, never exposed to the internet. |
| NFR-SEC-04 | No telemetry, no analytics, no third-party calls other than listed integrations. |

### Reliability and data safety
| ID | Requirement |
|---|---|
| NFR-REL-01 | Writes are atomic (write temp + rename); a crash never corrupts a file. |
| NFR-REL-02 | Nightly backup (FR-SYN-10); last successful backup age visible; warning (calm) if > 3 days. |
| NFR-REL-03 | All network integrations fail soft: the app works fully offline except fetching new data. |
| NFR-REL-04 | Tito survives app crashes (separate process, auto-restart). |

### Maintainability
| ID | Requirement |
|---|---|
| NFR-MNT-01 | Electron + React + TypeScript. Modules per persona with clear boundaries; shared AI layer, data layer, index. |
| NFR-MNT-02 | Core logic (parsing, sync, evidence, routing, privacy gate) covered by automated tests. |
| NFR-MNT-03 | Reuse from CV Project where it fits (`imapflow`, `pdfjs-dist` usage). |

---

## 17. Sync, devices and backup (`SYN`)

| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-SYN-01 | Main PC and uni laptop share the data folder via **Syncthing** (peer-to-peer, no cloud). Sync happens when both are on (accepted). | P4 | MUST |
| FR-SYN-02 | Each device has a device name (`main-pc`, `laptop` [A]); every file write records the device. | P1 | MUST |
| FR-SYN-03 | Per-device files (Tito) never conflict; shared entities use one file per entity to minimise conflicts. | P4 | MUST |
| FR-SYN-04 | Sync conflicts (Syncthing `.sync-conflict` files) are detected and shown calmly with a side-by-side choice. | P4 | MUST |
| FR-SYN-05 | Background tasks (Moodle sync, mail fetch, Claude batches) run on **one device at a time [A]**: the main PC when on, else the laptop; never duplicated. | P4 | MUST |
| FR-SYN-10 | Backups: nightly copy of the data folder to user-chosen target(s), keeping **14 daily + 8 weekly [A]** versions; configured in Settings (target, schedule, last backup, restore a version). | P1 | MUST |
| FR-SYN-11 | Restore never overwrites silently: restoring creates a copy of the current state first. | P1 | MUST |
| FR-SYN-12 | **Full version history of the data folder with git.** Every change to any file (app writes, Filippo/Obsidian edits, files arriving via sync) is committed automatically, debounced to at most one commit per **1 min [A]** per device, with a message naming what changed (e.g. "Orazio: moved Run 8 km", "Thoughts 2026-11-27"). The repository is local only: never pushed to any remote (BR-02). | P1 | MUST |
| FR-SYN-13 | **History per file:** every Markdown file has a timeline of all its versions (time, device, what changed) with a readable side-by-side diff. | P1 | MUST |
| FR-SYN-14 | **Restore at any granularity:** one file to any earlier version; a folder or the whole data folder to a point in time ("everything as of Tuesday 18:00"). A restore is itself a new commit, so it can be undone; nothing in the history is ever rewritten or deleted. | P1 | MUST |
| FR-SYN-15 | **Deleted files are recoverable from history** (in addition to `_trash/`), including files removed outside the app. | P1 | MUST |
| FR-SYN-16 | **Sync and history together:** `.git` is excluded from Syncthing (`.stignore`); each device keeps its own full history of the shared files. Syncthing's own file versioning (staggered) is also enabled as a second safety net. | P1 | MUST |
| FR-SYN-17 | **Backups include the full history** (`.git`), so a restored backup brings back every version, not only the latest state. A weekly integrity check (`git fsck`) runs and reports calmly if anything is wrong. | P1 | MUST |
| FR-SYN-18 | Large or non-text files (Moodle PDFs, Tito raw data) are kept out of git history [A] (covered by backups and Syncthing versioning only), so history stays fast. | P1 | SHOULD |
| FR-SYN-20 | Future: some non-private data may move to a cloud store for easier sync. Private data never does (BR-02). | later | MAY |

---

## 18. Matteo, Carmine, Android

### Matteo (`MAT`)
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-MAT-01 | Weather for Vienna from Open-Meteo: now, hourly today, 3-day outlook. Refresh every **2 h** and on app start. | P4 | MUST |
| FR-MAT-02 | Rain (≥ 60 % probability [A]) during an outdoor block → suggestion to move it (BR-01). | P4 | MUST |
| FR-MAT-03 | Shown on home and morning screens. | P4 | MUST |

### Carmine (`CAR`), later
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-CAR-01 | Interact with TrackLab data without opening TrackLab (ask questions, see recent activities, trends). | P9 | MUST |
| FR-CAR-02 | Sleep/recovery data may shape plans. | P9 | MAY |
| FR-CAR-03 | Training evidence: a TrackLab activity matching a training block marks it done (used from P7 via IR-08). | P7 | MUST |
| FR-CAR-04 | **Manual workout log** (no automatic TrackLab import for now): log a workout with sport (lifting / running / other), title, start, optional duration, optional linked calendar block and goal. Stored as a private `workout` entity in `carmine/workouts/`. | P2 | MUST |
| FR-CAR-05 | **Lifting:** exact sets per exercise: reps, weight (kg, 0 = bodyweight), optional RPE, warm-up flag. Quick entry: repeat last set, copy the last session of the same title, add +2.5 kg. | P2 | MUST |
| FR-CAR-06 | **Running:** exact splits: distance, time, optional average heart rate and split kind (warm-up, work, recovery, cool-down, steady); pace per split computed. | P2 | MUST |
| FR-CAR-07 | **Progress:** per exercise: best set, estimated 1RM (Epley), weekly volume (sets × reps × kg) and trend; running: weekly distance, pace per split kind over time, best times for 1 km / 5 km / 10 km / half marathon from logged splits. | P2 | MUST |
| FR-CAR-08 | A logged workout linked to a training block is evidence that the block is done (FR-TIT-09). Logged runs also feed the predicted race time (FR-ORA-35) until TrackLab import exists. | P2 | MUST |

### Android (`AND`), later
| ID | Requirement | Phase | Pri |
|---|---|---|---|
| FR-AND-01 | Real alarms on the phone set from AlessandrOS (wake time, block reminders). | P8 | MUST |
| FR-AND-02 | Calendar view and quick capture (command bar equivalent). | P8 | MUST |
| FR-AND-03 | Phone screen time via Android usage access, merged into Tito. | P8 | MUST |
| FR-AND-04 | Sync with the PCs (local server, LAN/Tailscale, pairing). | P8 | MUST |

---

## 19. Build phases

| Phase | Content |
|---|---|
| **P1** | Shell, tray, hotkeys, settings; data layer + index; AI layer + privacy gate + Ollama; Orazio core (views, blocks, goals, milestones, recurring tasks, routine & constraints, feedback, manual entry of lectures and exams); Alessandro (morning, evening, weekly basic, catch-up, rewards, command bar); basic Tito recording + evidence; git version history + backups + restore (single device: main PC only until P4) |
| **P2** | Carmine manual workout log (lifting sets, running splits, progress); CIS .ics import, SOGo CalDAV sync, exam detection; Umberto: Moodle sign-in, sync, PDF reader, section notes, add material, Moodle watcher; global search |
| **P3** | Emilio: Gmail + SOGo IMAP, local classification, important list, CIS change mails, reservations → Orazio, mail-to-self |
| **P4** | Laptop sync (Syncthing + conflicts), Matteo weather; Fabio, Filippo, Giacomo, chats (Claudio §12.3), Claude launch, blocks launch things |
| **P5** | Tito full: categories, views, on-plan check, nudges, project/game time, retention |
| **P6** | Claudio: usage, skills/agents browser, instructions graph, decision nodes, hooks, "what would happen?" |
| **P7** | Plans (study, training), weekly re-plan, predicted race time, learning goals, quiz + spaced repetition |
| **P8** | Android app |
| **P9** | Carmine and watch (separate project) |

---

### 19.1 Phase 1 milestones (agreed 2026-11-26)

| Milestone | Contents | Done when |
|---|---|---|
| **M1 Foundation** | Shell, tray, autostart, escape hotkey, settings, home skeleton; Markdown data layer + index + file watcher; git version history + backups + restore | App boots full-screen, writes/reads files safely, any file restorable to any version |
| **M2 Tito recording** | Active-window recording (basic), device name | Background process logs PC use reliably |
| **M3 Orazio calendar** | Views; blocks, recurrence, undo; manual entry of lectures/exams; goals, colours, milestones; routine & constraints; recurring tasks | The real week can be run in it by hand |
| **M4 AI layer** | Provider layer, privacy gate, Ollama, Claude headless, queue + logging | Test proves private text never reaches Claude; both providers answer |
| **M5 Evidence & rituals** | Auto-done from evidence; suggestions card; 3 thoughts; morning; evening; weekly recap; catch-up; celebrations; missed-block re-plan; schedule feedback | Daily loop runs within the time budgets (NFR-USE-01) |
| **M6 Command bar** | Global hotkey + free-text capture | Anything added from anywhere in ≤ 5 s |

Order: M1 → M2, M3, M4 in parallel → M5 → M6. Visual direction is decided before M3. Agent workflow setup happens before M1.
Bundles, builders and verifiers: `planning/phase-1-agent-split.md`.

## 20. Assumptions to confirm [A]

| # | Assumption | Where |
|---|---|---|
| ~~A1~~ | UI in English, Italian names and greetings: confirmed | FR-SYS-10 |
| A2 | Escape hotkey Win+Esc; command bar Ctrl+Alt+Space | FR-SYS-04, FR-AL-40 |
| A3 | Day starts at 04:00 (for "first open of the day") | FR-AL-01 |
| A4 | Evening shutdown offered 21:30; wake time = first block − 60 min | FR-AL-10, FR-AL-13 |
| A5 | Weekly review Sunday 18:00 | FR-AL-20 |
| A6 | Catch-up after ≥ 2 days without app/ritual | FR-AL-30 |
| A7 | Nudge: notification after 5 min off-plan, full-screen 10 min later | FR-TIT-07 |
| A8 | Block auto-done at ≥ 60 % on-plan time | FR-TIT-09 |
| A9 | Tito samples every 5 s, idle after 3 min, raw data kept 90 days | FR-TIT-01, FR-TIT-11 |
| A10 | Emilio is read-only (never marks read, never sends); stores summaries, not full mails | FR-EMI-02, FR-EMI-10 |
| A11 | Moodle deadlines become milestones automatically (facts, not AI changes) | FR-UMB-09 |
| A12 | Sync intervals (less frequent, changed): SOGo 60 min, mail 30 min, Moodle 6 h, weather 2 h; all also on app start + manual | various |
| A13 | Backups keep 14 daily + 8 weekly versions | FR-SYN-10 |
| A14 | Background tasks run on one device at a time, main PC preferred | FR-SYN-05 |
| A15 | Gmail via app password | FR-EMI-01 |
| A16 | Celebrations at randomised moments, not fixed thresholds (changed) | FR-AL-34 |

---

## 21. Open questions

| # | Question | Affects |
|---|---|---|
| ~~Q1~~ | Planning constraints: **entered by the user in the app** → FR-ORA-15/16. | resolved |
| ~~Q2~~ | UI language: **English** (Italian persona names and greetings). | resolved |
| Q3 | **What counts as on-plan per block type** (e.g. is YouTube ever OK during study)? Can be answered in P5. | FR-TIT-06 |
| ~~Q4~~ | Assumptions §20: **accepted** 2026-11-26, with A12 and A16 changed. | resolved |
