# AlessandrOS design system

Locked system for every screen. Theme **Aurora** (replaces Midnight, user request 2026-11-27: Apple-like, over the top, blur and glow).
Tokens: `src/renderer/styles/tokens.css` · base rules and net/aurora background: `src/renderer/styles/base.css` · glass: `.glass` class ·
font: Mona Sans variable (bundled from `@fontsource-variable/mona-sans`, no network).

## Update 2026-12-14: Apple-style night (v3, replaces the Aurora look below where they differ)
User request: redo the whole UI, Apple design rules, fix usability. Same tokens, new values and shapes:
graphite ground with a faint tinted glow (no grid, no drift), translucent sidebar and cards, 14px corners, pill buttons,
one blue accent (selection, primary action, now needle), Mona Sans at normal width (titles 600, big numerals 200-300).
Press feedback on pointer-down (scale 0.96-0.98) with a spring release (`--ease-spring`, no overshoot); reduced motion,
reduced transparency and more-contrast are handled in `styles/app.css`. Cards/inputs share one radius via the surfaces
block in `styles/app.css`. No side-stripe accents on rounded boxes: goal colour = tint + 1px outline.
Shell: sidebar with Search entry and Ctrl+1..9, Ctrl+0 shortcut hints; `ScreenBoundary` keeps the sidebar alive if a screen throws.
Still night only (no light theme). Details below that mention square surfaces, expanded 115% type or the net grid are superseded.

## Setup answers (self-answered in an autonomous run, 2026-11-26; the user may change any of them)
- **Material:** the app itself: the user's real calendar, rituals, workouts, projects. No stock photos, no stand-ins.
- **Audience:** one person, Alessandro, every day, full screen, keyboard first.
- **Use:** see the day at a glance and act on it (start the next block, log, capture) in seconds.
- **Tone:** cinematic night instrument, "over the top" (the user's words) through **scale**, not decoration:
  huge expanded light numerals (the clock, the day, the countdown), dark square surfaces, one cold azure signal.

## Theme: Midnight (dealt 2/3, seed personal-full-screen-desktop-app-f61f·c3f07601·2026-11-26·r0)
Deep ink-violet ground with aurora gradient light and a faint net grid behind everything (drifts slowly, off under
reduced motion). Cool white ink, Mona Sans: **expanded 115% at weight 300** for heads and big figures, normal
width 400/500 for controls. Surfaces are frosted glass (`--color-paper-2` + `--glass-blur` + `--glass-edge`), radius
22px. The azure accent glows (`--glow-accent`) on the "now" needle and focus. 1px `--color-rule` between rows.
Still no light sections.

## The signature
**The night clock and the day line.** On Home the current time is set in the expanded 300 cut at up to twice
`--text-display` scaled for a full screen (clamp, never fluid on data), with the day line under it: today's blocks
as a horizontal strip from first block to last, each segment in its goal colour, the current moment as a 2px azure
needle. Every persona screen reuses the strip idea (the week in Orazio, a session in Carmine).

## Colour roles
- `--color-accent` (azure) **only** for: the one primary action per screen, the current selection, the "now" needle,
  focus. Under 5% of any screen.
- **Goal colours (user requirement, waiver of the single-accent rule):** goals carry their own colour (FR-ORA-05).
  The palette for goals is a fixed set of 8 desaturated night tones at equal lightness (oklch L 70%, C 0.09,
  hues 20, 60, 110, 150, 190, 270, 310, 350), declared as `--goal-1..8` tokens. Goals use only these; the
  user picks one of the eight. They fill calendar segments and small markers, never a whole panel.
- Status: `--color-success`, `--color-error` from the scale; never a decorative dot.

## Layout (app screens)
- Shell: a left **dock** of personas (more than seven destinations) with the persona name in text, collapsed to a
  top menu under 60rem. Top bar inside the content: screen title in the expanded cut, the screen's one primary
  action on the right. Escape hotkey and tray are the OS chrome; no fake window chrome ever.
- Density: controls 32–40px, 44px hit targets, tables before cards, tabular numerals.
- Every data region has four states: loading (skeleton in the shape of what comes), empty (what belongs here and
  the one action that fills it), error (what broke, what to do), full.
- Motion is state only: `--dur-micro` / `--dur-short`, `transform`/`opacity` only, reduced-motion respected.
- Keyboard: every action reachable; `:focus-visible` ring in `--color-focus`, instant.

## Type
- `h1`/screen titles and big figures: expanded 300, `--tracking-display`, sentence case.
- Item titles 500 normal width; body 400; labels 500 one step smaller in `--color-muted`, sentence case, untracked.
- No mono, no tracked capitals, no eyebrows, no italic words in heads.

## Voice
Cool and spare: the hour, the count, the goal. Italian greetings (Buongiorno, Buonasera, Buonanotte) and persona
names; everything else English. Never guilt, never streak loss (BR-03).
