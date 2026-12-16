# Necessity goals, signal-only Today and Apple sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Goals built on a person, a promise and a deadline, synced both ways with Apple Calendar and Reminders, with Today cut down to signal vs noise.

**Architecture:** SQLite stays the source of goals. `core/sync.ts` reads Apple through a small `PhoneSync` interface, does a three-way merge against the last synced values, and writes either side. `src/phone.ts` is the only file that touches EventKit, so all sync rules are tested in Node with a fake.

**Tech Stack:** Expo 58, React Native 0.88, expo-calendar 58, expo-sqlite (node:sqlite in tests), node:test via tsx.

**Spec:** `docs/superpowers/specs/2026-12-16-necessity-goals-design.md`

## Global Constraints

- No new dependency. `src/core/*` imports nothing from React Native or Expo.
- At most 5 open goals and 7 deliverables a goal; become and deliverable up to 120 characters, who 60, what 120.
- Markers: `os://goal/<uid>` and `os://deliverable/<uid>`. Never change or delete an item whose marker doesn't match.
- The OS calendar and list go in iCloud, else on the phone. Never another account.
- Sync never deletes a deliverable from the database, and never throws into a brief or a screen.
- Days are local `YYYY-MM-DD` strings everywhere in core.
- From `app/`: `npm test` and `npm run typecheck` pass at the end of every task. Commit only if the user asks.

## Review Focus

- The user edits or deletes a deliverable while a sync is waiting on Apple: the edit wins next pass, and a reminder just made for a deleted deliverable is removed. (Task 2)
- The app is killed after Apple saves but before the id is stored: the next sync finds the item by marker and makes no duplicate. (Task 2)
- An event is moved to a day that has passed: the deadline follows and the goal shows as overdue, with no error. (Task 2)
- A reminder is renamed to nothing, or beyond 120 characters: an empty name is ignored and a long one is cut. (Task 2)
- A migrated database is opened again, or one older than commitments or WOOP is opened: goals appear once. (Task 1)

---

### Task 1: Goals, deliverables and migration

**Files:** Create `src/core/goals.ts`, `test/necessity.test.ts`. Modify `src/core/commit.ts`, `src/core/db.ts`, `src/core/os.ts`, `src/device.ts`. Delete `src/core/big3.ts`, `test/big3.test.ts`.

**Interfaces, produces:**

```ts
// goals.ts
export const MAX_OPEN = 5, MAX_DELIVERABLES = 7, TEXT_LIMIT = 120;
export interface Deliverable { id: number; uid: string; goalId: number; text: string; due: string | null; doneAt: string | null; hidden: boolean }
export interface Goal { id: number; uid: string; text: string; commitment: Commitment | null; deliverables: Deliverable[];
  deliveredAt: string | null; shelved: boolean; createdAt: string; movedInCalendar: boolean; event: 'ok' | 'removed' }
export const goalLine: (g: Goal, now: Date) => string;      // the spec's one line
export const goalsForBrief: (goals: Goal[], now: Date) => string;
export const noteText: (g: Goal) => string;                 // the spec's Share to Notes text
export function goalReminders(open: Goal[], now: Date): GoalReminder[];
// commit.ts
export const promise: (what: string, who: string) => string; // 'Show Ana a working demo', 'Train together · Ana'
// os.ts
goals(): Promise<{ today: string; open: Goal[]; delivered: Goal[]; earlier: Goal[]; canAdd: boolean }>
saveGoal(input: { id?: number; text: string; who: string; what: string; by: string }): Promise<Goal>
deleteGoal(id); setDelivered(id, delivered: boolean); pickUpGoal(id)      // pickUpGoal: earlier -> open
addDeliverable(goalId, text, due?: string | null); updateDeliverable(id, { text, due }); setDeliverableDone(id, done)
removeDeliverable(id); restoreDeliverable(id); putBackEvent(goalId)
markCommitmentSent(id, sent); suggestCommitment(text: string)
```

Tables: `promises` (goal, commitment, sync link) and `deliverables` (with sync link), plus `apple_removals` for Apple items still to delete. `Store.moveWeeklyGoals(now)` fills them from `goals` and drops `goals`, in one transaction.

- [ ] Write tests: `saveGoal` needs all four fields and refuses a sixth open goal; changing who, what or day redrafts and re-saving unchanged doesn't; an overdue goal's text can be edited without a new day; a moved deadline keeps a deliverable's own day; deliver then reopen keeps open deliverables open; 8th deliverable refused; order is soonest first, no commitment last.
- [ ] Write migration tests: this week's open and last week's unfinished goals open, with commitments; carried-over duplicates once; finished delivered; older unfinished `earlier`; WOOP and pre-commitment databases; opening twice changes nothing.
- [ ] Write tests for `promise` (`show you…`, `teach you what I've learned…`, `have you over…`, `train together`), `goalLine`, `noteText` and `goalReminders` (only the 18:00 eve and 09:00 send; the eve lists what's left) with the spec's exact strings.
- [ ] Run `npm test`, see them fail, implement, run again and see them pass.

### Task 2: Sync engine

**Files:** Create `src/core/sync.ts`, `test/sync.test.ts`. Modify `src/core/phone.ts`, `src/core/db.ts`, `src/core/os.ts`.

**Interfaces, produces:**

```ts
// phone.ts
export interface SyncEvent { id: string; marker: string | null; title: string; notes: string; day: string }
export interface SyncReminder { id: string; marker: string | null; title: string; due: string | null; done: boolean }
export interface PhoneSync {
  hasHome(source: PhoneSource, id: string): Promise<boolean>;
  /** In iCloud, else on the phone. Null when neither can hold one. */
  createHome(source: PhoneSource): Promise<string | null>;
  /** Everything in the home, plus these ids wherever they are now. Throws if it can't be read. */
  events(homeId: string, ids: string[]): Promise<SyncEvent[]>;
  reminders(homeId: string, ids: string[]): Promise<SyncReminder[]>;
  createEvent(homeId, item: Omit<SyncEvent, 'id'>): Promise<string>; updateEvent(id, change: Partial<Pick<SyncEvent, 'title' | 'notes' | 'day'>>): Promise<void>;
  createReminder(homeId, item: Omit<SyncReminder, 'id'>): Promise<string>; updateReminder(id, change: Partial<Pick<SyncReminder, 'title' | 'due' | 'done'>>): Promise<void>;
  remove(source: PhoneSource, id: string): Promise<void>;
}
// sync.ts
export class AppleSync { constructor(deps: { store: Store; phone: PhoneData; now(): Date; onChanged(): void });
  run(): Promise<void>;  /* never rejects */  removeAll(): Promise<boolean>; }
// os.ts
appleSync(): Promise<{ supported: boolean; on: boolean; access: Record<PhoneSource, PhoneAccess>; problems: string[] }>
setAppleSync(on: boolean, remove?: boolean): Promise<…same>; syncApple(): Promise<void>
```

Order in one pass: removals, then events (so a moved deadline reaches inherited days), then reminders. `PhoneData` gains `sync?: PhoneSync`. Runs are serialized, and a request during a run causes one more.

- [ ] Write a fake `PhoneSync` holding items in Maps, recording writes, able to fail, lose its home, or hide items.
- [ ] Write one test per row of the spec's two tables, and for: both sides changed; nothing changed writes nothing; denied access; home gone; two missing with none found; one missing then returning; changed id; lost marker; unmarked items never written; deliver and reopen; one half allowed; read error keeps both sides; no place to create a home.
- [ ] Write the Review Focus tests marked Task 2.
- [ ] Run, see them fail, implement, run and see them pass.

### Task 3: EventKit adapter and own-signal filter

**Files:** Modify `src/phone.ts`, `src/core/phone.ts` (`marker?: string | null` on `PhoneEvent` and `PhoneReminder`), `src/core/collectors.ts`, `app.json`, `App.tsx`, `test/phone.test.ts`.

- [ ] Write the test: marked events and reminders are left out of both Apple collectors, and others with ordinary URLs stay.
- [ ] Implement the filter, then `phoneData.sync`. iCloud is a CalDAV source titled iCloud. A reminder's `due` update passes `allDay: true`. A moved event keeps its time and length.
- [ ] Permission text: "OS reads your events to write your brief, and adds your deadlines if you turn that on." and the same for reminders and deliverables.
- [ ] Sync when the app opens or returns to the front, in `App.tsx`.

### Task 4: Shorter briefs

**Files:** Modify `src/core/compose.ts`, `src/core/briefs.ts`, `src/core/os.ts`, `src/api.ts`, `src/screens/Settings.tsx`, `test/core.test.ts`, `test/goals.test.ts`.

- [ ] Update tests: the prompt's headings are exactly Grounding, Signals, Left Out, Source Summaries, Sources, Note for Next Brief; no energy profile, Focus, Day Plan, "Make it necessary:" or "Send it:"; goals reach it as `goalLine`; a brief runs the sync before reading goals and is still written when it fails or takes over 10 seconds.
- [ ] Implement, removing the Energy setting and its saved value.

### Task 5: Today

**Files:** Modify `src/todayLayout.ts`, `src/screens/Today.tsx`, `App.tsx`, `test/todayLayout.test.ts`.

```ts
export interface ToolRow { slug: string; name: string; signals: number; noise: number; problem: string | null; summary: string | null }
export function signalNoise(parsed: Pick<ParsedBrief, 'priorities' | 'noise'>, sources: Source[], selected: string[],
  only: string | null): { tools: ToolRow[]; signals: Priority[]; noise: NoiseItem[]; total: { signals: number; noise: number } };
export function onScreen(markdown: string): string; // what Listen reads: no Grounding, Focus, Day Plan, Goal Progress or note
```

- [ ] Write tests: deselected tools' rows, signals, noise and counts go; unmatched items under All only; one tool narrows all three; `<Gmail>` and `gmail` match Gmail; a failed tool has a `problem`; `onScreen` drops those sections and keeps the rest.
- [ ] Implement, then rebuild the screen to the spec's sketch and remove the code it leaves unused.

### Task 6: Goals screen

**Files:** Rewrite `src/screens/Goals.tsx`. Create `src/goals/GoalCard.tsx`, `src/goals/GoalForm.tsx`, `src/goals/AppleSyncCard.tsx`. Modify `src/screens/Onboarding.tsx`, `src/screens/Settings.tsx` (data and erase text).

- [ ] Build the card, form, deliverables, delivered and earlier lists, saved picks and sync card from the spec. After each change, reload, then `syncApple()` and reload.
- [ ] `npm run typecheck` passes.

### Task 7: Docs and checks

**Files:** Modify `README.md`, `SETUP.md`, `SECURITY.md`.

- [ ] Describe the new Today, Goals, briefs and sync, and correct every "read only" and "stays on this phone" claim for Apple data.
- [ ] Full tests and typecheck. Build in the iOS Simulator, then check the spec's Simulator list.
- [ ] One fresh reviewer reads the whole change. Fix what's real.
