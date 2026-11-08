# Eiyu pre-launch roadmap (replaces the 2026-10-11 S04–S14 draft)

Date: 2026-11-09 (Asia/Manila).
Status: approved by the owner on 2026-11-09. It replaces S04–S14 of `2026-10-11-eiyu-evolution-roadmap.md`. That document's October product decisions (skill XP and curve, tiers, skills layout) still stand where this one cites them.

## Context

The 2026-10-11 roadmap (`docs/plans/2026-10-11-eiyu-evolution-roadmap.md`) turned the owner's own list of notes, written while using the app, into a heavy 14-slice contract. S01–S03 shipped: Google sign-in, verified email, and the 18+ / AI agreement, which S03b scaled back. Version 1.3.0 is on the owner's phone. Since then, more decisions were made, and the code has moved on.

The owner's goal is a Google Play listing eventually, but not yet. For now the work is polishing, and the list may still change. The owner has delegated the order. Claude implements every item on the list the same way as before. When it's all in, the owner does their own manual end-to-end testing and real use, and decides on Play later.

This document is the lighter replacement: a short ordered list of pieces, each re-checked when it starts.

## What the owner's list asked for, and where it stands (checked in code on 2026-11-09)

| Owner's item | Status |
|---|---|
| Google sign-in | Done (S03) |
| Verified email before the weekly review | Done (S02). It now also needs the 18+ box and the AI agreement. |
| Weekly review: no auto-generation, Generate button, 2-a-week counter | **Not built.** Both platforms generate on open (`fetchOrCreateWeeklySummary`, called from `mobile/components/status/weekly-debrief.tsx` and `web/src/web/WebStatus.tsx`). The button says REGENERATE. The limit is 2 a day. |
| Weekly review writing focused on habits, up to 2 paragraphs | **Not built.** The prompt in `ai-proxy-generator.ts` `promptFor` asks for 2–4 sentences. The input (`ai_tracker_week_input`, 056) has no schedules. |
| Skills on daily quests, 6 tiers | **Not started** |
| "Class" → "Perceived title" | **Not started.** The label is in `mobile/components/eiyu/account-header.tsx:131` and `web/src/web/AccountShell.tsx:123` |
| Mobile header: name/title too far from rank | **Not started** (`account-header.tsx`, a 58% maxWidth button) |
| Coffee button and pop-up | **Not started** |
| Caching / optimisation | Mobile is in good shape: persisted, account-keyed, offline queue. On web the cache lives in memory only. Becomes a short measured piece (P6). |
| Privacy / legal | Decent for now, per the owner. The text names Groq, which matches live. It does not yet mention stage suggestions; that waits for the next notice-version bump. Becomes a light check. |
| Mobile: Saturday wraps alone | **Bug confirmed:** `quest-editor.tsx` has 7 chips × minWidth 40 + 8px gaps, which is 328px, but only 320px is available on a 360dp screen |
| Mobile: radar differs from web | **Confirmed:** mobile is fixed at max 50 (`hero-panel.tsx:31`), web scales to the data (no `PolarRadiusAxis`) |
| Mobile: quest board text too big | Not assessed yet |
| Mobile: double tap on a counter quest jumps 3 → 5 → 4 | **New bug** (owner's report). My guess: an optimistic update that is counted again when the server responds. |
| Mobile: review reminders | A baseline works (`mobile/lib/notifications.ts`). Audit only. |
| Mobile: more widgets (Daily-only, 1-Time-only) | One widget, `EiyuToday`, exists. Optional. Needs a native build. |
| Found while checking: the "limit reached" message never shows | **Bug:** the UI matches `'regen cap reached'`, but 030 raises `'daily summary regeneration limit reached'`. The tests mock the old text. |

## Order (Claude's call, delegated by the owner)

Each piece is session-sized and ends with the handoff, continuation prompt, and stop described in "Slice boundary" below. A piece starts with a short re-check: brainstorm only the open questions listed, then the writing-plans skill, then tests first.

**P1: Correctness fixes (both platforms where they apply)**
- Reproduce and fix the counter jump: double tap on a quantity quest, 3 → 5 → 4. Use systematic debugging and a failing test first. Check web as well.
- Fix the limit-message mismatch. Match on a stable code, not the message text, and update the mocks to the real server text.
- Fix the "Weekly review needs…" text that also shows on stage suggestions (from handoff 052).
- Correct the stale `backend/supabase/README.md:3`, which still says 066–068 are "local only".
- Why first: a counter that lies is worse than any layout issue, and these are small.

**P2: Look and layout**
- Perceived title in visible text and accessibility labels on both platforms. The database field keeps its name.
- Mobile header: name/title sit next to the rank, like the web.
- Weekday picker: seven equal columns on one line at 360dp and smaller, with full day names for screen readers.
- Radar parity: one shared scale rule for both platforms, guarding zero and high values. Compare screenshots on phone and web.
- Quest board text sizes: reassess the mobile scale with the impeccable skill. Check large font settings.
- Checked on the Oppo with the dev build and adb screenshots.

**P3: Weekly review rework (owner's items 1 and 2, done together so people re-agree only once)**
- Opening Status/Weekly only reads. Generate runs only on a tap.
- "x of 2 this week" counter with the reset day. The first generation counts. The count is shared across devices and enforced on the server. This replaces the daily `weekly-summary-initial` bucket and the daily regen cap for this feature. Reuse the existing reservation, refund, and one-row-per-week machinery (030/045/046). Do not build a parallel system.
- Writing: up to 2 paragraphs of about 5 sentences each. Focus on the named habits, with stats counted correctly. Cover review, evaluation, and 1–2 doable suggestions. The server-built input gains each habit's schedule and due days, so an unscheduled day is not a miss. A sparse week gets a shorter review, not padding.
- A new AI notice version that also covers stage suggestions (the fold-in decided 2026-11-08). One re-tick for everyone. Word it broadly ("your habits, their schedules, completions and progress"), so that skills arriving in P4 don't force a second re-tick. Fold in the small policy items from handoff 052: the "plus 12 months" wording and the Terms text still called a stub.
- **Output room (found 2026-11-09):** the generator caps output at `maxOutputTokens: 512` / `max_tokens: 1024` (`ai-proxy-generator.ts:192,202,413`). `gpt-oss-20b` spends part of that on reasoning, so two 5-sentence paragraphs may get cut off. Raise the caps and check the real cost and length against Groq with several sample weeks before calling the writing done.
- **Mobile display (found 2026-11-09):** `weekly-debrief.tsx` shows only the first 160 characters (`SHORT_LIMIT`), which would hide almost all of a two-paragraph review. Show readable paragraphs on both platforms, with a deliberate expand control if one is still needed.
- Treat habit names as untrusted model input, so a habit named like an instruction can't steer the review. Use sample weeks for the review: empty, sparse, scheduled 3 days a week, easy completions only, and a hostile habit name.
- Likely split into P3a (Generate, the counter, the server allowance) and P3b (input, prompt, notice, display).
- Open at the start: re-confirm the week rules simply (my lean is Monday–Sunday in the account timezone, keeping S01's extra timezone-change rules only if they are already built and cheap). Also: what happens to this week's existing review and count at the cutover.

**P4: Skills (rules confirmed by the owner in October, kept as theirs)**
- A "Track as skill" toggle on the daily quest form. Only future completions earn. XP matches the attribute: 20 full, 4 easy (`FULL_XP`/`EASY_XP` in `packages/shared/src/logic/eiyu-logic.ts`). The curve is `100 + (N-1)*25` (reuse `levelProgress`). Six tiers × 10 levels: Novice, Intermediate, Advanced, Master, Legend, Transcendent.
- The award comes from the same completion event as the attribute award. No double award on retry, offline replay, or two devices. Undo reverses it.
- Shown under the attributes on the Board card (compact, with View all) and in a Skills tab in Status.
- Data housekeeping: add the skills tables to the export manifest (the export contract is generated from it), make sure account deletion removes them, and key any cached skill query to the account so it clears on logout.
- New screens work in dark and light mode and in all 8 colour palettes.
- One skill per daily quest, with an editable name that defaults to the quest name. This follows the owner's note "the habit at the same time becomes a skill". Grouping several quests into one skill is not in scope.
- Open at the start: mockups on both platforms (the owner asked to deliberate the look), whether recovery completions earn, and what happens at max level.
- Likely split into P4a (database and rules) and P4b (screens).

**P5: Coffee button**
- An icon beside the profile control (web top right, mobile header), labelled "Support the developer". A pop-up with a short note and a link to a hosted page. No Stripe and no card handling in the app. It unlocks nothing.
- **Owner prerequisite, flagged now:** pick the site (Ko-fi, Buy Me a Coffee, or similar) and create the page before P5 starts.
- Google Play's rules on tips are checked at Play time. If needed, the link is hidden in the Play build.

**P6: Caching and speed check (the owner's item 5, kept small)**
- Measure first: cold and warm start on the Oppo, first load of the web app, its bundle size, and the number of requests on Board and Status.
- Change only what the numbers justify. Candidates: saving the web query cache to the browser so the web also opens instantly (account-keyed, cleared on logout, like mobile), and trimming the largest bundle chunks.
- Report the before and after numbers.
- Why not a light check only: the owner asked for this explicitly. Mobile is already good, so this stays a short, measured piece rather than a rebuild.

**P7: Optional extras (only if the owner still wants them when we get there)**
- Reminders audit: fix the defects found. Add new controls only if the owner asks.
- Daily-only and 1-Time-only widgets, using the existing snapshot pipeline. Native build.
- Suggest stages on mobile, for parity with the web.

**R: One release, then the owner's testing**
- Everything is built and checked locally on one feature branch, then released together. Each step needs a yes: hosted migrations, the `ai-proxy` deploy, a push to main (Vercel deploys), and one EAS production build installed on the Oppo.
- Before the first hosted step: take a fresh hosted backup (the one from 2026-11-07 predates 066–068), write a rollback note, and check the live migration state against local SQL. Migrations here are applied by hand, so the deployed state can drift.
- Bump the app version: 1.4.0, versionCode 5. Check the runtimeVersion policy, so that later over-the-air updates reach the new build.
- After the deploy: watch the `ai-proxy` logs for a while. This also closes runbook step F from S03.
- Optional, each with a yes: remove the unused hosted secrets (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `AI_RETRY_ENABLED`) and the leftover empty S02 tables and the inert function.
- Then the owner runs their own end-to-end test and real use. A checklist for that run includes the items not yet tested from 052:
  - wrong-password and wrong-code messages;
  - Export Prepare;
  - the Terms screen on a brand-new Google sign-up;
  - the stage-suggestion limit;
  - the widget;
  - plus every piece above.

**Later: Google Play (the owner handles the timing)**
- A developer account, the closed test (as far as I know, new personal accounts need about 12 testers for 14 days; check the current rules), a `.aab` build, the data safety form, the content rating, the privacy link, the tip-policy check, and a legal text pass.

## Rules carried over (unchanged)

- Tests first, with edge and negative cases. Show real command output before calling anything done.
- Ask before every hosted step, download, and deletion. The owner types passwords, codes, and Google approvals.
- Slice boundaries and handoffs follow the section below, strictly.
- Expo SDK 54 docs before mobile code. PowerShell for `gh` and installs.
- Size every choice for a simple habit tracker. Don't stack cautious defaults.
- Light checks inside each piece: any new cached data is keyed to the account and cleared on logout, and any change to the data flow updates the policy text and the export.

## Slice boundary, handoff and continuation prompt (owner's rule, 2026-11-09)

Every piece above is a slice. Split pieces (P3a/P3b, P4a/P4b) are separate slices, and R counts as one slice.

**The sequence, every time a slice is complete:**
**Finish slice → Create handoff → Provide continuation prompt → Stop.**
- The next slice always starts in a fresh session.
- A slice counts as complete only when its gates pass: tests written first and green with real output shown, the required checks run, and its device or browser checks done. Then the work is ready for the next slice.
- A slice that is blocked or only partly verified is **not** complete. It gets no numbered handoff and the plan does not advance.

**The handoff:**
- **Location:** `docs/handoff/NNN-handoff.md`, using the next unused three-digit number (re-scan the folder first; never overwrite). The highest today is 052. This planning step takes 053, so P1's will be 054.
- **Never committed,** because the repo is public.
- **It must hold everything a new session needs to continue seamlessly:**
  - the slice ID and title, marked COMPLETE, with the date;
  - what was built, and the exact behaviour or contracts (database, RPC, API, types);
  - the decisions made, and the reasons for any material tradeoffs;
  - the branch, the real commit hashes, `git status`, and the uncommitted files to preserve;
  - the files changed and their purpose;
  - the tests and commands run, with their actual results, including red-before-green evidence;
  - device and browser evidence;
  - local versus hosted state: what is deployed and what is not;
  - known limitations and open questions;
  - the owner's pending items;
  - the exact next slice, its prerequisites, and its first concrete task;
  - the continuation prompt, embedded in full.

**The continuation prompt:**
- It is given to the owner in chat as well as embedded in the handoff.
- It is filled from the real, completed state, never from the plan's expectations.
- It must name:
  - the repo path;
  - the files to read first (AGENTS.md, this roadmap, the new handoff, and the slice's spec or plan if one exists);
  - an instruction to check `git status` and `git log`, and to preserve uncommitted handoffs;
  - what was completed;
  - the next slice and its prerequisites;
  - the first concrete task;
  - its completion gates;
  - the rules: tests first, Expo SDK 54 docs, ask before hosted steps, downloads and deletions, and this same Finish → Handoff → Prompt → Stop rule.

**The 250k session limit:**
- Each session stays under about 250k tokens.
- If a slice won't finish before the limit (start wrapping up around 200k), write an INCOMPLETE checkpoint instead of a numbered handoff: `docs/handoff/YYYY-MM-DD-<slice>-INCOMPLETE.md`, also uncommitted. Give its own continuation prompt, then stop. The fresh session finishes the same slice, and only then writes the numbered handoff.
- Before starting, size each slice to fit. Split it rather than plan to overflow.

**Exemptions:**
- The limit may be exceeded only when the task's importance requires it, or when stopping would hurt quality (for example, mid-way through a migration or a deploy that must not be left half-done).
- The reason is recorded in the handoff or checkpoint.
- An exemption never skips the handoff or the stop. It only moves where the stop happens.

## Claude's own calls (for the owner to check)

- The order above.
- One release at the end instead of hosted deploys after each piece.
- Merging S04 and S05 into P3.
- Privacy folded into each piece (plus the P3 notice bump and a legal pass at Play time). Caching became the short measured P6.
- P3 comes before P4, with the notice worded broadly enough to cover skills. The alternative, skills first, would make the owner's most-wanted change (the review) wait longest.
- A new branch `feat/pre-launch-polish` cut from `3c09bdb`, which is `origin/main`. Local `main` lags behind it. Small Conventional Commits go on the branch locally. Pushing it to GitHub needs a yes.
- One skill per quest (above).
- The owner is the only real user (confirmed 2026-11-09), so P3 switches over cleanly at R. There is no overlap period for old clients. Old 1.3.0 behaviour may break between the hosted deploy and installing the new build.
- P1 ships with R, not on its own (delegated to Claude). The counter bug only affects the owner's own counts. An early release would add a Vercel push and an over-the-air update to approve for little gain, and the owner tests everything at the end anyway. If the owner finds it annoying in daily use before then, P1 can ship early with an over-the-air update.

## After approval

1. Save this as `docs/plans/2026-11-09-eiyu-pre-launch-roadmap.md` and add a "Superseded by …" line at the top of the 2026-10-11 roadmap. Ask before committing (docs/plans may be committed after a secrets scan).
2. Still open from S03, for the owner: leave the two hosted test accounts as they are, or turn AI off on them.
3. Treat this re-planning as a finished phase. Write `docs/handoff/053-handoff.md` (uncommitted) recording the new roadmap, the decisions from 2026-11-09, and the open owner items. Give the continuation prompt for P1, then stop.
4. P1 starts in a fresh session: create the branch, then use systematic debugging on the counter jump.

## Verification

- Per piece: the shared, web, and mobile test suites; typecheck, lint, and the web build; db tests on the disposable stack (54321/54322); Deno tests for ai-proxy when it changes. Show the real output.
- Visual pieces: screenshots from the browser pane and adb on the Oppo.
- At R: the owner's own end-to-end run on the phone and the web.
