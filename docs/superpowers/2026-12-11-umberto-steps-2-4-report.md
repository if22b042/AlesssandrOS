# Umberto steps 2–4: what was decided, and what is left to check

Built on branch `claude/umberto-s2-4-cda8bf`. Not merged, not pushed, never run against real data.
From step 3 generation on, the work had no separate review (user asked for a lean process), and no screen was
looked at in the running app.

## Rulings (cost if wrong)

Step 2
- Readers use `exam-info.md` directly; the brief only mirrors it (mirror stale until the next brief update).
- "Seen" = topic page shown for 3 s, or practice evidence (relabel).
- Topic states never go down, only "Worth a refresh" (a forgotten topic can still read exam-ready).
- Exam-ready needs 3 card reviews in 14 days (one constant).
- The sheet is remade only on request (one click).

Step 3
- Starter sets are scoped to each lecture's topics (6 cards).
- Old exams are read again for each mock instead of digested (repeat cost).
- Every chat message is a generation request answered by a scope line (no free conversation).
- Weak topics and mistakes are added at call time, not written into `brief.md`.
- Code decides items per topic; covering the whole subject wins over the weighting cap.
- Own questions: at most one per set and 10% of cards.
- Mock default: 90 minutes, "Estimated from the slides". An empty answer scores 0 but is not counted as a weakness.
- The old one-PDF quiz screen is gone; its backend (`plans:quiz-generate`) is still there, unused.

Step 4
- Study time is written once per counted minute (no batching).
- Idle cutoff 3 minutes; chat time counts only after something was asked.
- Claude proposes hours still to do (clamped to 4 per day left); the bar shows done + that (the plan said
  "from today", the spec "deserved vs done").
- Hours done are per course, not per exam (two exams of one course share them).
- The guide covers current-semester courses with an Orazio exam milestone.
- "Plan in Orazio" sends hours, toughness and weak topic titles to Orazio's planner as course material.
- A grade is "secured" or "out of reach" only if that holds for every value of a "not told yet" result.

## Left for you

1. `npm install --save-exact pdf-lib@1.17.1`
2. Sign in to the Claude CLI, then try it on a copy of the data: sync, subjects fill, a topic opens, practice,
   a mock, the guide, Plan in Orazio.
3. Look at the new screens (layout is unverified), including printing the sheet.
4. Check that the OpenCode fallback makes no tool calls and that `Read(./**)` refuses files outside the staged folder.
5. Check chats are versioned when `.gitignore` has CRLF line endings.
6. Merge when happy.
