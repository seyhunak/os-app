# Commitments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tie each Weekly Big 3 goal to an outside commitment the user makes, and have briefs plan back from it.

**Architecture:** Pure helpers in `app/src/core/commit.ts` suggest and draft commitments. `Store` keeps four new columns on `goals`. `os.ts` exposes `setCommitment` / `clearCommitment` / `markCommitmentSent`. `goalsForBrief` sends commitment state to the model, and new rules in `compose.ts` act on it. The Goals screen edits commitments and shares the draft through React Native's `Share`.

**Tech Stack:** Expo / React Native, TypeScript, expo-sqlite (node:sqlite in tests), `node:test` via `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-13-commitments-design.md`

## Global Constraints

- OS never sends anything. The draft leaves the app only through `Share.share`.
- No new dependencies and no contacts permission.
- Commitments are optional. A goal without one behaves exactly as before.
- Dates are local YYYY-MM-DD, and helpers take `now: Date` (the existing `big3.ts` style).

## Review Focus

- An old database with no commit columns: the migration adds them, and goals load with `commitment: null`.
- Editing the Big 3 text (`setGoals`) keeps a goal's commitment, the same way it keeps `doneAt`.
- A commitment whose day has passed: the brief says "N days overdue", not a negative "days left".
- An empty "who" or "what" is refused with an `OsError`. Who/what are trimmed and capped at 60 / 120 characters.
- Carrying over drops a commitment whose day is before today.

---

### Task 1: Pure helpers (`core/commit.ts`)

**Files:** Create `app/src/core/commit.ts`; Test `app/test/commit.test.ts`

**Produces:**
- `interface Commitment { who: string; what: string; by: string; sentAt: string | null }`
- `suggestCommitment(goal: string, now: Date): { what: string; by: string }`: the template table from the spec; `by` is this Friday, or next Friday when this Friday is before today.
- `draftMessage(c: Pick<Commitment,'who'|'what'|'by'>): string`: e.g. `Hi Ana — I'd like to show you a working demo on Fri 19 Dec. Does that work for you?`
- `daysLeft(by: string, now: Date): number`
- `commitmentLine(c: Commitment | null, now: Date): string`: `committed: <what> to <who> by <date>, N days left` / `due today` / `N days overdue`; `commitment drafted, not sent: …`; `no one is expecting this yet`.

Tests: one test per template keyword group, the Friday rollover, the draft text, and all `commitmentLine` states including overdue.

### Task 2: Store and Os

**Files:** Modify `app/src/core/big3.ts` (Goal gets `commitment: Commitment | null`; `goalsForBrief(goals, now)` appends `(commitmentLine)` to open goals; `goalReminders` adds the day-before 18:00 and morning-after 09:00 reminders), `app/src/core/db.ts` (columns, `toGoal`, `setGoals` keeps them, `setCommitment(id, c | null)`), `app/src/core/os.ts` (`setCommitment(id, {who, what, by})`, `markCommitmentSent(id, sent)`, `clearCommitment(id)`, `suggestCommitment(id)`; carry over keeps future commitments), `app/src/core/briefs.ts` (pass `now`). Test: `app/test/big3.test.ts`, `app/test/goals.test.ts`.

Tests: migration on a table without the columns; save → set → edit text keeps it; mark sent; carry over keeps future and drops past; reminder ids and times; brief goal lines.

### Task 3: Prompt rules (`compose.ts`)

Add the three rules from the spec beside the goals rule, and the line format to Goal Progress guidance. Test: the prompt contains "Make it necessary:".

### Task 4: Goals screen

`GoalRow` shows the commitment line and opens `CommitmentEditor` (who, what, day chips, share draft, I sent it, remove). Verify with `npm run typecheck`.

### Task 5: Verify and ship

`npm test` and `npm run typecheck` in `app/`, update the README Goals section, commit, and open a PR.
