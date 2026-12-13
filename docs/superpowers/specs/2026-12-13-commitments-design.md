# Commitments: make each goal necessary

## Why

People put off what nobody is waiting for. A goal becomes urgent when someone outside expects
something by a date ("arrange to teach it next Friday"). OS should tie each Weekly Big 3 goal
to an outside commitment, help the user make one, and plan the week back from its date.

## Goals

- Each open goal can carry a commitment: **who** is expecting it, **what** they'll get, and **by** which day.
- A goal with no commitment gets a suggestion and a drafted message, and the user sends it from their own apps.
- Briefs treat a commitment as a deadline: they plan backwards from it and get more urgent as it gets close.
- For a goal with no commitment, the brief's next action in Goal Progress is to make one.

## Non-goals and anti-goals

- **OS never sends anything.** Composio stays read-only. The draft leaves the app only through the
  phone's share sheet, and the user sends it.
- No contacts permission and no new dependency.
- The model never writes the draft and never makes up a person. If it can't name someone from
  source_data, it says "someone".
- Commitments are never required. A goal works the same without one.

## Approaches

- A. The brief model proposes each commitment and writes the draft. Rejected: a 4B model makes up
  people and dates, and it adds tokens to every brief.
- B. The app suggests commitments from templates, and briefs only read them. Reliable, but the
  brief knows nothing about them.
- **C. (picked) B, plus** commitments sent to the brief and a one-line "make it necessary" next
  action from the model. The app guarantees the suggestion and the draft, and the model adds who
  from the day's tools.

## Design

**Data.** Four nullable columns on `goals`, added with `ALTER TABLE` when missing:
`commit_who`, `commit_what`, `commit_by` (YYYY-MM-DD) and `commit_sent_at`. A commitment
is *drafted* until the user marks it sent, and *made* after that. `setGoals` keeps a goal's
commitment the way it keeps `done_at`. Carrying over a goal keeps its commitment if `commit_by`
is today or later.

**Suggestions (`core/commit.ts`, pure, tested).** `suggestCommitment(goalText, now)` matches the
goal's words to a template:

| Goal mentions | Suggested commitment |
|---|---|
| learn, study, read, course, language | teach what I've learned in a 20-minute session |
| build, ship, launch, code, app, write, draft, design | show a working demo / the draft |
| run, gym, fit, train, weight, marathon | train together / enter an event |
| meet, friends, network, social, people | host a dinner |
| anything else | show my progress |

The default day is this Friday, or next Friday when this Friday has passed.
`draftMessage(c)` writes a message like "Hi Ana — I'd like to show you a working demo on Friday 19 Dec.
Does that work for you?" "I" is the user.

**Goals screen.** Each open goal shows a second line:
- none: "no one's expecting this yet · make it necessary"
- drafted: "drafted: demo to Ana by Fri 19 Dec · not sent"
- made: "demo to Ana · Fri 19 Dec · 3 days"

Tapping it opens an inline editor with who, what (prefilled from the suggestion), a day chooser
(Fri, next Mon, next Fri, ±1 day), **share draft** (the share sheet), **I sent it** (marks it made),
and **remove**. Done goals show their commitment muted, with no editor.

**Brief.** `goalsForBrief` adds the commitment to each goal line:
- `- Ship beta (committed: demo to Ana by Fri 19 Dec, 3 days left)`
- `- Ship beta (commitment drafted, not sent: demo to Ana by Fri 19 Dec)`
- `- Ship beta (no one is expecting this yet)`

New prompt rules:
- A committed goal is a deadline. Plan backwards from it, and with 2 days or fewer left its next
  step goes first in Focus.
- A drafted commitment's next action is to send it.
- With no commitment, the next action in Goal Progress starts with "Make it necessary:" and offers a
  concrete outside commitment to a person named in source_data, or "someone".

The brief parser stays the same.

**Reminders.** A local reminder at 18:00 the day before a *made* commitment
("Tomorrow: demo to Ana"), and one at 09:00 the morning after a commitment was drafted but not
sent ("Send it: demo to Ana").

## Left to the builder

The exact template words, the styling (in line with the existing Goals screen), the test layout
(`test/commit.test.ts`, plus additions to `goals.test.ts` and `big3.test.ts`).
