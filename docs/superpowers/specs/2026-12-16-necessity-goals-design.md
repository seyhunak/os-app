# Today as signal vs noise, goals built on necessity, and two-way Apple sync

Items marked *(call)* were decided while writing this, not by the user. Everything else is what the
user asked for or approved.

## Why

The user wants goals to work through circumstances, not willpower:

1. Change your external circumstances before trying to change yourself internally.
2. Create real commitments, deadlines and accountability.
3. Replace "Am I ready?" with "What must I deliver by the deadline?"

So a goal starts with the person you want to become and the circumstance that makes it necessary.
Today is left with one job: what matters in your tools and what doesn't. Because the commitment has
to live where the user already looks, it also goes into Apple Calendar and Reminders.

## Goals

- Today shows only signal vs noise, for the selected tools, and can be narrowed to one tool.
- The Goals tab replaces the weekly Big 3 with necessity goals: become, who, what, by when, and
  what must be delivered.
- Deadlines and deliverables sync both ways with Apple Calendar and Reminders.
- A goal can be shared to Apple Notes through the share sheet.

## Non-goals

- Reading Apple Notes. iOS has no API for it, and the user chose the share sheet only.
- Background sync. Changes are picked up when the app opens or a brief is written.
- Writing to any Composio tool. They stay read-only.
- Sync on Android. Goals work there without it.
- Importing reminders or events from the user's other lists and calendars. Ones added to the OS list
  or calendar become goals: see [Goals in Reminders](#goals-in-reminders-both-ways).

## Anti-goals

It has failed, even if it technically works, if:

- OS changes or deletes an event or reminder it didn't create.
- Lost access, a missing list or an iCloud delay makes OS delete a goal's deliverables.
- The user's own commitments come back on Today as signals or noise.
- A goal can't be used until Apple access is allowed.
- OS contacts anyone. It drafts, and the user sends.

## Approaches

- **A. Two-way sync (picked by the user).** OS's database holds the goal. Apple holds copies, and
  changes there flow back. More to build and test, but there's one tick, wherever it's made.
- **B. Write only.** Simpler, but every deliverable would be ticked twice.
- **C. Apple Reminders as the only store.** Ruled out: Android would have no goals, and turning off
  access would make them disappear.

For Notes, Shortcuts could read and write but needs two shortcuts set up by hand and opens another
app each time. The user chose the share sheet.

## Today

In order: greeting and date, listen, signal vs noise, then the existing schedule prompt, new brief
buttons and earlier briefs.

Removed from the screen: Expecting You, the Big 3, Focus, Day Plan, Note for Next Brief and Latest
Updates. Recent updates are still listed in the Update sheet.

```
good morning
Morning brief, Wednesday, 16 December 2026
[ listen ]

signal vs noise                3 signals · 6 noise
 All tools                                  3 / 6
 Gmail            ███░░░░                   2 / 3     <- tap to show only Gmail
 Apple Reminders  █░░                       1 / 2
 Slack            couldn't be read

 01  [Gmail]  Sam needs the pricing page ...  92/100
 ...
 noise                         6 items left out  show
```

- The tool rows are the filter. One is selected at a time, starting at All. Tapping the selected
  tool returns to All. The counts in the heading follow the filter.
- Only tools selected in Settings now appear. If an older brief read a tool that has since been
  deselected, its row, signals and noise are hidden, and the counts leave them out.
- An item whose tool can't be matched to any known tool shows under All only. *(call)*
- The filter resets when another brief is opened. *(call)*
- Each tool's summary and read status, now in the collapsed Sources list, shows when that tool is
  the filter. The separate Sources list goes. A tool that wasn't read says why in its row. *(call)*
- Old unstructured briefs still show as plain Markdown.

## What a brief writes

Since Focus, Day Plan and Goal Progress no longer appear anywhere, the model stops writing them.
*(call)* They're most of a brief's output, so briefs also get shorter to generate and to listen to.

- Sections kept: greeting, Grounding (still not shown, the model reasons from it), Signals, Left
  Out, Source Summaries, Sources, Note for Next Brief (not shown, but the next brief reads it).
- The **Energy** setting only shapes the Day Plan, so it's removed from Settings and the prompt.
  *(call)*
- The parser keeps reading the old sections, so older briefs open without errors.
- Signals are scored against the open goals and their deadlines. Evidence that helps or blocks a
  deliverable, or comes from the person expecting it, scores higher, and more so with 2 days or
  fewer left.
- Each goal reaches the model on one line:
  `- Someone who ships in public (committed: show you a working demo — to Ana, by Fri 18 Dec, 2 days left; still to deliver: record the walkthrough, fix the login crash)`
- The "Make it necessary" and "Send it" suggestions leave the prompt. The Goals tab does both,
  without a model.
- Listen no longer reads Grounding or the note aloud, since neither is on the screen. *(call)*

## Goals tab

### A goal

```
someone who ships in public
Show Ana a working demo
Fri 18 Dec · 2 days left

what must I deliver by the deadline?
 ✓ Record the walkthrough
 ○ Fix the login crash            Thu 17 Dec
 + add

[ delivered ]   share · share to notes · edit
```

- **Become:** "I want to become...", up to 120 characters.
- **Circumstance:** who expects it, what they'll get, and the day. The existing suggestions, day
  chips, drafted message, share button and "I sent it" carry over.
- **"What" stays an action,** as it is now, written to follow "I'd like to": "show you a working
  demo". Existing commitments, suggestions and the drafted message don't change. Wherever it's shown
  about the person, "you" becomes their name: "Show Ana a working demo". Without a "you", the name
  follows: "Train together · Ana". *(call)*
- **Deliverables:** up to 7 *(call)*, each up to 120 characters, with an optional day. Without one,
  a deliverable is due on the deadline. They can be added, ticked, edited and removed.
- **New goal:** become, who, what and day are all needed to save. Deliverables can come later. The
  form asks for the circumstance directly, and never asks whether the user is ready.
- **Up to 5 open goals** *(call)*, so the list stays short. Not tied to a week.
- **Delivered** finishes the goal and moves it to **delivered**, a list below, newest first. It can
  be reopened there. Deliverables left open stay unticked, as a record. Ticking every deliverable doesn't finish the goal by itself, because the
  promise is kept only when the person gets it. *(call)*
- **Past the deadline,** a goal stays open and asks: "delivered", or "set a new day".
- **Changing who, what or the day** makes the commitment a draft again, as it does now. The card
  says "Ana doesn't know yet", with the new message ready to share.
- A goal can be deleted, after a confirmation.
- Order: soonest deadline first, then goals with no circumstance.

### Goals that exist today

- Open goals from this week, and unfinished ones from last week, become open goals. Their text goes
  into "become" unchanged, and commitments and sent status carry over. If that makes more than 5,
  all are kept, and no new one can be added until there's room.
- One without a commitment shows "no one's expecting this yet · make it necessary" and isn't synced
  until it has one.
- A goal already carried over from last week isn't added twice.
- Finished goals go to the delivered list. Older unfinished goals go to a collapsed **earlier**
  list. Saved goals stay available as one-tap picks for "become".
- Migration runs once, in one transaction, and loses nothing.

### Notifications

- Kept: 18:00 the evening before the deadline, now listing what's still to deliver, and 09:00 each
  morning while a draft hasn't been sent.
- Removed: Friday's "still open" and Monday's "set your Big 3".

## Apple sync

### Turning it on

A card in the Goals tab, on iPhone only: "keep deadlines in Calendar and deliverables in
Reminders". It's off until the user turns it on, and then iOS asks for access. It doesn't depend on
whether Apple Calendar or Reminders are selected as brief tools. *(call)* If only one is allowed,
that one syncs. If access is denied, the card offers Open Settings.

Turning it off stops the sync and asks whether to keep or remove what OS added. Erasing everything
in Settings also removes it, and the confirmation says so. *(call)*

The card says what it means for privacy: what OS adds follows the phone's own Calendar and
Reminders settings, so with iCloud on, it goes to iCloud. README, SECURITY.md and the two
permission messages now say "stays on this phone" or "read", and must be corrected.

### What's written

| OS | Apple |
|---|---|
| A goal with a circumstance | An all-day event on the deadline, in a calendar named "OS". Title: "Show Ana a working demo". Notes: become, and the deliverables |
| A deliverable | An all-day reminder in a list named "OS", due on its own day or the deadline |
| A deliverable ticked or unticked | Its reminder is completed or reopened |
| A goal delivered | The event stays, and its open reminders are completed |
| A goal or deliverable deleted | Its event and reminders are deleted |

- OS creates the calendar and the list in iCloud, or on the phone itself when iCloud isn't set up.
  It never uses a Google, work or other account. *(call)* Colleagues could see a goal there, and
  Google Calendar would bring it back to Today as a signal. If neither place works, that half isn't
  synced and the card says why.
- OS remembers the calendar and list it made by id. It never takes over one that's merely named "OS".
- Every item carries a marker in its URL field: `os://goal/<uid>` or `os://deliverable/<uid>`, with
  a random uid. OS only ever changes or deletes an item whose marker matches its records.
- The stored Apple id finds an item first, then the marker, since iCloud can change ids. If an item
  found by id has lost its marker, OS leaves it alone and stops syncing it.
- **A delivered goal is frozen.** It leaves the sync, so later changes in Apple don't alter a kept
  promise. Reopening it reopens only the reminders that delivering completed, then syncs again.
  *(call)*

### What comes back

| Change in Apple | In OS |
|---|---|
| Reminder ticked or unticked | Deliverable ticked or unticked |
| Reminder renamed or given a new day | Deliverable changes. A day after the deadline is accepted and marked |
| Reminder deleted | Deliverable hidden, with "removed in Reminders · undo" on the goal |
| Event moved | The deadline moves and the commitment becomes a draft again: "You moved this to Mon 21 Dec. Tell Ana." |
| Event given a time | Only its day is used, and the time is left alone |
| Event title or notes changed | Ignored and left alone *(call)* |
| Event deleted | The goal stays. The card says "removed from Calendar · put it back" *(call)* |

When the deadline moves, deliverables without their own day move with it.

### Which side wins

OS keeps the last synced values of each item and compares both sides with them, field by field:

- Only one side changed: that change is copied.
- Both changed: Apple wins.
- Neither changed: nothing is written.

**Missing items.** A reminder that's gone may be deleted, or iCloud may not have delivered it yet,
and iOS doesn't say which. So sync never destroys a deliverable *(call)*:

- It's only hidden. Undo brings it back and makes a new reminder, and if the reminder turns up
  later, the deliverable comes back by itself. Hidden ones aren't sent to briefs.
- If two or more are missing and none of OS's reminders can be found, it's treated as a delay:
  nothing changes, and the next sync looks again.
- An item counts as missing only if access is granted, the OS list or calendar is there and was
  read without an error, and the item isn't found by id or marker.

If the whole list or calendar
is gone, OS makes it again and puts the items back. *(call)* Any error leaves both sides as they
were and is retried at the next sync. The Goals tab then says "couldn't sync with Reminders" and
never blocks editing.

### When it runs

When the app opens or returns to the front, when the Goals tab opens, before a brief reads the
goals, and after any change to a goal. One sync runs at a time, and a request made during one runs
once after it. A failed sync never stops a brief.

### One phone

Goals live on one phone, as they do now. A second device or a reinstalled app doesn't recognise
OS items already in iCloud, so it leaves them alone, makes its own calendar and list, and the old
ones have to be deleted by hand. Restoring goals from Apple is out of scope. *(call)*

### Not its own signal

Items with an `os://` marker are left out of what briefs read from Apple Calendar and Reminders.
Their content reaches the brief through the goals.

### Known library behaviour

Checked in the installed `expo-calendar` 58:

- It can create calendars, reminder lists, events and reminders, and read and write their URLs.
- Updating a reminder's date without passing `allDay: true` turns it into a timed reminder. The
  native code accepts `allDay`, though the TypeScript type for updates leaves it out.
- Changing or deleting a reminder *list* needs Calendar access too, so OS never does either.

## Share to Notes

On a goal, **share to notes** opens the share sheet with plain text, and the user picks Notes:

```
Someone who ships in public
Show Ana a working demo, by Fri 18 Dec 2026

What must I deliver by the deadline?
[x] Record the walkthrough
[ ] Fix the login crash, by Thu 17 Dec
```

OS doesn't know whether it was saved, and doesn't claim it was. It's separate from **share**, which
sends the drafted message to the person. On Android it's labelled "share as text". *(call)*

## Testing

- Unit tests with a fake phone for every row in both sync tables, both-sides changes, denied
  access, a missing list, a list still filling up, changed ids, lost markers, delivering and
  reopening, accounts other than iCloud, and read errors, and that unmarked items are never touched.
- Tests for migration from the current goals table, the Today filter, the prompt and older briefs.
- In the iOS Simulator: make a goal, see it in Calendar and Reminders, tick and move it there, and
  see both changes in OS.

## Left to the builder

File layout, table and column names, exact wording and styling in line with the current screens,
and how the sync is split into pieces. README and SETUP.md must describe the new behaviour.

## Goals in Reminders, both ways

Added later the same day, and it replaces what's above where they differ. With sync on and no
deliverables, the OS list was empty, which looked broken. The user asked for goals themselves to sync
both ways, and approved this.

| In Reminders or Calendar | In OS |
|---|---|
| An open goal is a reminder in the OS list: its wording, due on the deadline | Written when sync runs, with or without someone expecting it |
| Goal ticked | The goal is delivered, which completes its other reminders |
| Goal unticked | The goal opens again, if there's room |
| Goal renamed | The goal's wording changes |
| Goal given another day | The deadline moves, as when its event is moved, and the event follows in the same sync |
| Goal's reminder deleted | The goal stays, with "removed from Reminders · put it back" |
| A new reminder in the OS list | A new goal, with no one expecting it yet. Its day is offered as the deadline |
| A new event in the OS calendar | The same |

Approaches: making each new reminder a deliverable was ruled out, since nothing says which goal it
belongs to. Nesting deliverables under their goal isn't possible: the library has no subtasks.

Calls made while building:

- **What becomes a goal:** items in OS's own list or calendar, not done, with a name and an empty URL
  field, that don't repeat. Events must be today or later. One named like an open goal
  becomes that goal's event or reminder if it has none. Any other namesake is left alone for good,
  so a lost marker can't make copies.
- **Marking:** OS writes its marker in the item's URL field. That's the only thing it adds to it.
- **More than 5 open goals:** the rest wait where they are, and the sync card says how many.
- **An event the user made** keeps its notes. Its title is the goal's wording, and renaming either
  renames the other.
- **Turning sync off and removing** leaves items the user made. So does erasing, which also takes the
  marker off them. Deleting the goal in OS deletes them, and the confirmation says so.
- **An item that lost its marker** is remembered, so it never comes back as a new goal.
- **An event made to repeat** stays when its goal is deleted, since only one of them would go.
- **Both moved:** if the event and the reminder were moved to different days, the reminder's day wins.

Notes stays a one-time copy: iOS has no way for an app to read it.
