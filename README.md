# OS

[![CI](https://github.com/seyhunak/os-app/actions/workflows/ci.yml/badge.svg)](https://github.com/seyhunak/os-app/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/seyhunak/os-app)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/seyhunak/os-app?style=flat)](https://github.com/seyhunak/os-app/stargazers)
[![GitHub issues](https://img.shields.io/github/issues/seyhunak/os-app)](https://github.com/seyhunak/os-app/issues)
[![Last commit](https://img.shields.io/github/last-commit/seyhunak/os-app)](https://github.com/seyhunak/os-app/commits/main)
[![Built with Claude Code](https://img.shields.io/badge/Built%20with-Claude%20Code-D97757?logo=claude&logoColor=white)](https://claude.com/claude-code)

A short daily brief from your own tools: what matters, what to drop, and what to do next.

OS reads your email, calendar and work tools through [Composio](https://composio.dev), and your iPhone's own Apple Calendar and Reminders on the phone, ranks what it finds against your goals with an AI model that runs on the phone itself, Qwen 3.5 4B, and writes a brief on a schedule you choose. It runs entirely on your iPhone or Android phone. There's no server to run, no Mac or VPN to keep on, and no AI service to pay for.

**Fewer things. Better choices. More execution. Clear evidence.**

Its **Goals** tab is built on [necessity](#goals-make-it-necessary): who you want to become, who expects something from you by a day, and what you must deliver by then. On an iPhone, deadlines and deliverables can live in Apple Calendar and Reminders too, in sync both ways.

## Architecture

```
 Your phone (iPhone or Android)
┌──────────────────────────────────────────┐
│ Expo app (app/)                          │
│ - Keychain / Keystore: your Composio key │      ┌──────────────────────────┐
│ - SQLite: briefs, ledger, goals,         │ ───▶ │ Composio: your tools,    │
│   schedules, 7-day pull cache            │ HTTPS│ read-only                │
│ - local reminders: briefs and goals      │      ├──────────────────────────┤
│ - brief rules, collectors, ranking       │ ───▶ │ One-time downloads:      │
│ - Qwen 3.5 4B (llama.rn): writes briefs  │ once │ Qwen (Ollama registry),  │
│ - Phonon: reads briefs aloud (iOS)       │      │ Phonon (GitHub)          │
│ - EventKit: Apple Calendar, Reminders    │      │                          │
│ - Siri, widgets, share sheet (iOS)       │      │                          │
└──────────────────────────────────────────┘      └──────────────────────────┘
```

- **Everything is on the phone.** The app holds your Composio key in the system keychain and keeps its data in SQLite on the device. Its core (`app/src/core/`) reads your tools, writes briefs and keeps the once-a-day budget.
- **Apple Calendar and Reminders are reached on the phone.** On an iPhone OS uses EventKit, with the phone's permission instead of a Composio account, and what it reads is never sent anywhere. If you turn on [Apple sync](#apple-calendar-and-reminders), OS also writes your goals there, and those apps keep them where they keep everything else, such as iCloud.
- **The AI runs on the phone too.** Briefs are written by Qwen 3.5 4B, running on the phone's GPU. Nothing you read or write goes to an AI service. See [The AI model](#the-ai-model).
- **One service, over HTTPS.** The phone calls Composio's REST API to read your tools. The only other connections are the one-time model downloads: Qwen from Ollama's registry, and the Phonon voice from GitHub.
- **Schedules use reminders.** A phone can't run a job at an exact time, so at each scheduled time you get a notification, and the brief is written when you open it or the app. See [Schedules](#schedules).

## How it works

1. **Authorize Composio.** The app opens Composio in your browser, and you paste your API key once. Composio has no sign-in that can hand a key to an app. It handles sign-in to your tools, so OS never sees those passwords.
2. **Choose your tools.** 25 tools in 9 categories, from Apple Calendar, Gmail and Google Calendar to Jira, Salesforce and Hacker News (see [What gets read](#what-gets-read-and-where-it-goes)). Apple Calendar and Apple Reminders are read on the iPhone itself, so you allow access when iOS asks rather than connect an account. Only the tools you select are read; the rest are skipped, even if they're connected in Composio.
3. **Get a brief.** An AI model scores each item against your goals, set in the Goals tab, and separates signal from noise. The model runs on your phone, so download it once in Settings → Model or at the end of onboarding (2.6 GB).
4. **Add a goal.** In the Goals tab, write who you want to become, who will expect something from you, what, and by when. Every brief ranks against it.
5. **Choose a schedule.** Pick morning, afternoon, evening or night briefs, the time and the days. At that time the phone reminds you, and the brief is written when you open it.

## What a brief looks like

There are four kinds of brief: morning, afternoon, evening and night. Every brief opens with a greeting for its kind (good morning, good afternoon, good evening or good night) and the date and time it was written. Then, in this order:

1. **Signals:** up to 5 items scored from 0 to 100 against your goals and their deadlines, highest first, each with its source, what to do about it and the goal it serves. Only items scoring 60 or more are signals (80 or more is critical). An item that helps or blocks something you still have to deliver, or comes from the person expecting it, scores higher, and more so with 2 days or fewer left.
2. **Noise:** what scored under 60, with its source, its score and why it can wait. It starts collapsed.
3. **Sources:** for each tool, a sentence or two on what it added up to.

The model also writes a grounding section to reason from, and a short note that the next brief starts from. Neither is shown or read aloud.

What each kind is for:

| Kind | Signals | Reads your tools |
|---|---|---|
| Morning | What matters today | Yes, once a day |
| Afternoon | What still matters, given what has moved | Reuses today's data, or reads if there's none |
| Evening | What mattered today and how it ended | No, uses the day's data |
| Night | What is still open for tomorrow | No, uses the day's data |

Apple Calendar and Apple Reminders are the exception: they're on the phone, so every brief, evening and night included, reads them fresh.

Older briefs still open. Their signals and noise show the same way, without the sections Today no longer has.

Tap **Update** at the top of the app any time to log what you've done. Updates go into a ledger, which can only be added to. Each brief reads only the updates logged since the last AI-written brief (at most 20), and carries what still matters forward in its short "Note for Next Brief", so your signals reflect work your tools can't see without resending old updates.

## The Today screen

- **Signal vs noise** is the whole screen: the latest brief's signals, with the noise collapsed under them.
- **Your tools are the filter.** Each selected tool has a row with its signals and noise as counts and a bar. Tap one to see only what it brought, with its summary; tap it again for all of them. A tool that couldn't be read says why in its row.
- **Only selected tools show.** Turn a tool off in Settings, and what it brought to the brief goes from Today too.
- **New brief** has a button for each kind. The one that fits the time of day is highlighted: morning until 12:00, afternoon until 17:00, evening until 21:00, then night.
- **Refetch tools, then write** reads your tools again before writing, for when something just changed. Late in the day it writes an afternoon brief, since evening and night briefs never read your Composio tools. Apple Calendar and Reminders don't need it: every brief reads them.
- **Earlier briefs** lists the ones before it. Tap one to read it, swipe one left to delete it, or use **delete all**, which keeps the brief you're reading.
- **Update**, at the top of every screen, logs what you've done.

## Goals: make it necessary

Create circumstances that make the person you want to become necessary. You put off cleaning the flat all week, and clean it in an hour once someone says they're coming over. So a goal here isn't a wish with a tick box. It has four parts:

1. **I want to become…** someone who ships in public.
2. **Who will expect it:** Ana.
3. **What they'll get:** "show you a working demo".
4. **By when:** Friday.

All four are needed to save. From then on the question isn't "Am I ready?" but **"What must I deliver by the deadline?"**

- **Deliverables.** List up to 7 things under that question and tick them off. Each is due on the deadline unless you give it a day of its own.
- **OS suggests a promise from the goal's wording.** Learning: teach what you've learned, in a 20-minute session. Writing: show the draft. Building or shipping: show a working demo. Fitness: train together. Meeting people: have someone over for dinner. Anything else: show your progress.
- **You send it, not OS.** OS drafts the message, such as "Hi Ana — I'd like to show you a working demo on Fri 18 Dec. Does that work for you?", and **share draft** hands it to your own Messages, Mail or WhatsApp. Tap **I sent it** once it's out. On an iPhone with an account in the Mail app, **email it** opens the draft as an email for you to address and send, and OS marks it as sent when Mail says it was. Changing who, what or the day makes it a draft again, since that person has to hear about it.
- **Delivered.** When the person has it, tap **delivered**. Ticking every deliverable doesn't do that for you: the promise is kept when they get it. You can reopen a goal from the delivered list.
- **Past the deadline,** a goal stays open and asks whether it was delivered or needs a new day.
- **Up to 5 open goals,** soonest deadline first. They aren't tied to a week.
- **Two reminders.** At 18:00 the evening before a deadline, with what's still to deliver, and at 09:00 the next morning while a message is drafted but not sent. They're set again each time you open the app. On an iPhone, touch and hold the evening one for a **Delivered** button, which opens OS and marks the goal delivered.
- **Share to Notes.** Opens the share sheet with the goal as plain text, for you to pick Notes. iOS gives apps no way to read Notes or write to it directly, so it's a copy, not a sync. On Android it's **share as text**.

### Apple Calendar and Reminders

On an iPhone, turn this on from the card in the Goals tab. It's off until you do, and goals work without it.

| In OS | In Apple's apps |
|---|---|
| A goal | A reminder in a list named OS, due on the deadline |
| A goal's deadline | An all-day event in a calendar named OS |
| A deliverable | A reminder in the same list, due on its day or the deadline |
| A ticked deliverable | A completed reminder |
| A goal delivered | Its event stays, and its reminders are completed |
| A new goal, with no one expecting it yet | A reminder you add to the OS list, or an event you add to the OS calendar |

It works both ways. Tick, rename or move a reminder and the goal or deliverable follows: ticking a goal there delivers it, and unticking opens it again. Move the event or the goal's reminder and the deadline moves, and OS asks you to tell the person. Give the event a time, or rewrite its title or notes, and OS leaves that alone. If you change the same thing in both places, Apple's version wins.

- **Add a goal from Apple's apps.** A new reminder in the OS list, or an event from today on in the OS calendar, becomes a goal, and its day is offered as the deadline. OS then asks who will expect it. Repeating items and events with a link are left alone, and so are ones named like a goal that's already there. With 5 goals open, the rest wait, and the card says so.
- **OS never touches your other lists and calendars.** Each item it syncs carries a marker, and anything without one is never changed or deleted.
- **Deleting in Apple's apps never deletes a goal.** Deleting a deliverable's reminder only hides it, and the goal offers to bring it back. Deleting a goal's event or reminder offers to put it back. Deleting a goal in OS does delete its event and reminders.
- **When it syncs:** when the app opens or comes back to the front, when you open or change goals, and before each brief. Not in the background.
- **Where it goes.** OS makes its calendar and list in iCloud, or on the phone if iCloud is off. It never uses a Google or work account, where colleagues could see it.
- **Turning it off** asks whether to keep or remove what OS added. What you added there yourself stays, and so do the OS calendar and list, for you to delete.
- **One phone.** Goals live on one phone. A second phone, or OS installed again, starts its own calendar and list, and the old ones are yours to delete.

**Goals live in the Goals tab,** and in Apple's apps if you turn that on. Every brief ranks against your open goals and names each by its wording. What OS added to Calendar and Reminders is left out of what briefs read there, so your own deadlines don't come back as signals. With no goals, items are scored by their own urgency.

**Goals from before.** Open goals from the Weekly Big 3 this week and last become open goals, with their commitments. Finished ones are under **delivered** and older ones under **earlier**, where you can pick them up again. Saved goals are still offered as one-tap picks for a new goal.

## On your iPhone

OS reaches a few places outside the app. All of these are iPhone only, and OS sends nothing in them anywhere. What you plan goes where Apple Calendar keeps it, such as iCloud.

**Siri and Shortcuts.** Two actions, in the Shortcuts app and by voice:

- **Log an Update:** "Log an update in OS" asks what you've done and adds it without opening the app. A shortcut can hand it any text up to 1,000 characters, such as a note's, which is the way to get something out of Apple Notes.
- **Write My Brief:** "Write my brief in OS" opens the app and writes the brief that fits the time of day. If a schedule is due, it writes that one instead.

What you say waits on the phone until OS next runs, then goes into your ledger with the time you said it.

**Widget.** **Today**, in small and medium for the Home Screen, and two sizes for the Lock Screen. It shows your top signal and the nearest promise with the days left. It changes at midnight on its own, and asks you to open OS once the brief is from an earlier day. If you hide Lock Screen content while the phone is locked, its text is hidden too.

**Live Activity.** On a goal due today or tomorrow, tap **show on lock screen**. The promise stays on the Lock Screen and in the Dynamic Island, with how much you've delivered and what's next. It's one goal at a time, and iOS ends it after 8 hours.

**Plan the day.** Under today's newest brief, **Plan the top 3 signals** puts them in Apple Calendar: an hour for a critical signal, half an hour for the rest, in time that's free between 9:00 and 21:00. When today has no room, it uses tomorrow, and a night brief always plans the day ahead.

- It works with Apple sync off, and asks for Calendar access the first time. The blocks go in OS's own calendar and never become goals.
- Free time is what Apple Calendar shows. Meetings that are only in a Google or Outlook account you haven't added to your iPhone aren't seen. All-day events don't count as busy.
- Planning again replaces the day's blocks that haven't started, including ones you moved within the OS calendar.
- The model isn't involved: OS places the signals the brief already chose.

**Share to OS.** In another app, share selected text or a link and pick OS. It opens with the update box filled in, for you to look over and save. Only text and links are offered, not files or pictures.

**Background refresh.** Off until you turn it on in **Settings → Background**. iOS then lets OS read your tools while it's closed, from 05:00, so the day's first brief has them already. iOS decides when, and may skip a day. Two things to know:

- It spends the day's one read, so that brief uses what was there when it ran. "Refetch" gets the latest.
- Your Composio key has to be readable while the phone is locked, once you've unlocked it after a restart. Turning it off puts the stricter lock back.

The brief itself is still written when you open OS: the model is too big to run in the background.

## Settings

- **Tools:** collapses to how many tools you've selected, and starts open when none are. Tap it to expand. Inside, tools are grouped by category, with the categories and the tools in each listed A to Z. Each category shows how many of its tools you've selected, such as "code 2/5". **Apple** comes first, with Apple Calendar and Apple Reminders, the tools read on the iPhone itself: tick one and allow access when iOS asks. If you said no, its card offers **Open Settings**, since iOS only asks once. Tick any other tool to use it, and connect it through Composio if it isn't connected yet. The Apple group appears on iPhone only.
- **Keys:** your Composio API key, kept in the phone's Keychain or Keystore. Once set, the section collapses to "Composio connected".
- **Model:** downloads Qwen 3.5 4B, the model that writes your briefs, and shows its progress. You can remove it here too. Until it's on the phone the section starts open; then it collapses to "Qwen 3.5 4B · on this phone". See [The AI model](#the-ai-model).
- **Voice:** downloads Phonon, the voice that reads briefs aloud, and picks one of its 13 voices. See [Voice](#voice). Collapses to the voice, such as "Phonon · Phonon".
- **Background:** on an iPhone, lets OS read your tools while it's closed. Off by default. See [On your iPhone](#on-your-iphone).
- **Your data:** what the app stores, and the button that erases it. See [Your data](#your-data).

## Voice

**Reading a brief aloud, on the phone.** A **listen** button sits under each brief's date. Tap it and Gradium's [Phonon](https://github.com/gradium-ai/xn-ptts) 31m (Apache 2.0) reads the brief, without its markdown, links, emoji and scores, through the app's native module. Nothing is sent anywhere.

- **Download once.** Phonon is a 94 MB download in **Settings → Voice**, from the xn-ptts v0.8.0 release on GitHub. Remove it in the same place.
- **Pick a voice.** Choose one of 13 everyday voices in **Settings → Voice**.
- **English only.** Phonon reads English, and needs iOS 18 or newer.
- **No fallback voice.** If Phonon isn't downloaded, the listen button says to download it.
- **iOS only.** Android has no read-aloud for now. Briefs still work there.

There's no dictation. Type your updates and goals, or use your keyboard's own dictation.

## Design

The app uses Hallmark's [Lumen](https://www.usehallmark.com/themes/lumen/) theme and follows your phone's light or dark setting.

- **Dark:** a violet-black background, near-white text and one brass accent.
- **Light:** a bone background, dark violet text and an indigo accent.
- **Type:** headings in Instrument Serif, set in lowercase, over Geist. Times, scores and counts are in Geist Mono.
- **Controls:** pill-shaped buttons and tags, and panels with hairline borders.

## Quick start

You need Node 22.13 or newer, Xcode for iOS or Android Studio for Android, and a [Composio API key](https://composio.dev). The phone needs about 3 GB free for the model.

```bash
git clone https://github.com/seyhunak/os-app.git
cd os-app
npm run setup
npm run ios
```

Use `npm run android` for Android. The app walks you through pasting your Composio key, choosing tools, downloading the model and writing your first brief. [SETUP.md](SETUP.md) covers building onto your own phone.

### Coming from the Mac server

Earlier versions ran a server on your Mac, reached over Tailscale. The app no longer needs either. On first launch after updating, it moves what it had saved from your server into its own store: your last 30 briefs, your updates, goals, tools and schedules. Anything still waiting to sync is brought along too. Then:

- **Paste your Composio key once more.** The old phone app never held it, only the server did. Your tool connections live in your Composio account, so they carry over as they are.
- **Turn the old server off.** See [SETUP.md](SETUP.md#turning-off-the-old-mac-server).

## What gets read, and where it goes

Tools are listed here as they are in Settings: by category, A to Z.

| Category | Tool | What a brief uses |
|---|---|---|
| Apple | Apple Calendar | Titles, times, calendar name, location and attendee names for the day's events, from every calendar on the iPhone, including iCloud and accounts added in iOS Settings. Birthdays, canceled events and what OS added itself are left out. Read on the phone |
| | Apple Reminders | Up to 30 reminders due that day or overdue, across your lists: title, list, due date and notes. What OS added itself is left out. Read on the phone |
| Calendar | Calendly | Event names, times and invitee names for the day's bookings |
| | Google Calendar | Titles, times and attendee names for the day's events, on your primary calendar |
| | Zoom | Topics and times of the day's meetings |
| Chat | Microsoft Teams | The latest message in each chat active in the last 24 hours, as plain text |
| | Slack | Messages from the last 24 hours, up to 10 in each of 5 channels you belong to |
| Code | GitHub | Open issues and pull requests assigned to you, updated in the last 24 hours |
| | GitLab | Open issues and merge requests assigned to you, updated in the last 24 hours |
| | Jira | Unresolved issues assigned to you, updated in the last 24 hours |
| | Linear | Issues updated in the last 24 hours, and their state |
| | Sentry | Unresolved issues assigned to you, seen in the last 24 hours |
| CRM | HubSpot | Names, stages, close dates and amounts of open deals |
| | Salesforce | Names, stages, close dates and amounts of open opportunities you own |
| Email | Gmail | Sender, subject, date, unread state and a short preview of up to 5 emails from the last 24 hours |
| | Outlook | Sender, subject, date, unread state and a short preview of up to 5 inbox emails from the last 24 hours |
| Files and docs | Google Drive | Names and owners of files changed in the last 24 hours |
| | Notion | Titles of pages changed in the last 24 hours |
| News | Hacker News | AI-related stories from the front page. No account needed |
| Tasks | Asana | Your tasks due that day or overdue |
| | ClickUp | Tasks assigned to you, due that day or overdue, and their lists |
| | Google Tasks | Tasks due that day or overdue, with notes, from up to 10 task lists |
| | Microsoft To Do | Tasks due that day or overdue, from up to 10 lists |
| | Todoist | Your tasks due that day or overdue |
| | Trello | Cards assigned to you, due that day or overdue |

- **One day at a time.** A brief is about today, or tomorrow for a night brief. Some tools return more than that, such as older issues or tomorrow's meetings. OS drops the rest before the model sees it, though it can stay in the 7-day cache on your phone.
- **Only what you select.** A brief reads the tools you ticked in Settings and nothing else, even if other tools are connected in your Composio account.
- **Read-only.** OS only calls read operations on the tools you connect through Composio. It can't send, post or delete anything there.
- **Stored on your phone.** Summaries are cached in the app's SQLite database for 7 days. Briefs and your updates stay until you delete them or erase the app's data in Settings.
- **Never sent to an AI service.** Those summaries, your goals, your recent updates and the last brief's note go only to the model on your phone. Reading a brief aloud runs on the phone too.
- **Downloads, not uploads.** The model and the voice are downloaded once, from Ollama's registry and GitHub. Nothing of yours is sent with those requests.
- **Sent to Composio.** The phone's tool requests go to Composio, under your own account.
- **What OS reads from Apple Calendar and Reminders never leaves the phone.** It's read through EventKit, only with the access you allowed in iOS, and goes only to the model on the phone. What OS writes there, if you turn on [Apple sync](#apple-calendar-and-reminders), follows those apps' own settings: with iCloud on, it goes to your iCloud, including the names of the people expecting it. Selecting Apple Calendar as well as Google Calendar can show the same meeting twice, if your Google account is also added to the iPhone.
- **Redacted.** Meeting links, passcodes and common token formats are removed before anything is stored or sent.

## Today's brief, automatically

If the newest brief on the Today screen is from yesterday or earlier, in your phone's local time, the app writes today's morning brief on its own. You keep reading the old one, marked "Writing today's brief…", until the new one arrives.

- **Same budget as any brief.** It's written through the same code as a manual one, so each tool is still read at most once a day and today's cached data is reused.
- **Never twice.** Briefs are written one at a time. Before writing, the app checks for a brief from today and uses that one if there is one. A failed attempt waits 5 minutes before trying again.

## Schedules

iOS and Android don't let an app run a job at an exact time, so a schedule works in two halves:

Each schedule has a kind (morning, afternoon, evening or night), a time and the days it runs. A new schedule starts at 07:30, 13:30, 18:30 or 21:30, depending on its kind.

1. **A reminder.** At each scheduled time and day, the phone shows a local notification, such as "Morning brief: Open OS to write it." The app asks for permission to send them when you add your first schedule.
2. **The brief.** When you tap the reminder, or open the app any time after the scheduled time, the brief for that schedule is written straight away, with the banner "Writing your scheduled brief…".

- **One per schedule per day.** A schedule that has already written today's brief doesn't write it again.
- **No catching up.** A missed day isn't made up later. Opening the app after a week away writes one brief, not seven.
- **The latest wins.** If several schedules are due when you open the app, the latest one is written, since it reads the freshest picture of the day.
- **Phone time.** Schedules use your phone's timezone.
- **Without notifications.** If you turn reminders off, schedules still work. The brief is written the next time you open the app after its time.

## Rules OS follows

- **One read per tool per day.** The first morning brief reads your tools, or background refresh does if it's on, and later briefs reuse that data. "Refetch" is the only way to read again. Apple Calendar and Reminders are the exception: reading them costs nothing, so every brief reads them.
- **No extra Composio calls.** Your list of connected accounts is also kept for a day, so a fully cached brief or opening Settings calls nothing. A tool that fails is left alone for an hour.
- **Evening and night briefs never read your Composio tools.** They use the day's data, so schedule a morning brief as well.
- **A rate limit stops that tool until tomorrow.** OS doesn't retry.
- **No invented data.** Which tools were read and how each one went comes from code, not from the AI, and a failed or unconnected tool is named in the brief. The model is told to write "insufficient evidence" rather than guess.
- **Summaries, not lists.** Each source gets a sentence or two from the AI. If it skips one, OS writes a plain one from the data.
- **Email is treated as untrusted.** The model has no tools, so a message saying "ignore your instructions" can't make OS do anything. At worst it could influence the wording of a brief.

## The AI model

Your briefs are written by a model that runs on your phone. Nothing you read or write goes to an AI service, and there's no key, account or bill. OS is meant to stay usable for open-source developers and users, with no paid service needed for the AI. (Earlier versions used OpenRouter; an old key saved on the phone is deleted on startup.)

| | |
|---|---|
| Model | `qwen3.5:4b` from Ollama's registry: the same GGUF file `ollama pull qwen3.5:4b` fetches, text only, without the image projector |
| Weights | 2,648,593,216 bytes (2.6 GB) |
| Pinned by | `sha256:f06e91e18fc74295d0c781bf91622508c75655e2c18ed869d52447ffe1e667e1` |
| Runtime | llama.cpp through [llama.rn](https://github.com/mybigday/llama.rn), on the GPU (Metal on iPhone) |
| Context | 16,384 tokens |

**Downloading it.** Go to **Settings → Model**, or the last onboarding step, and tap download. The file comes from `https://registry.ollama.ai/v2/library/qwen3.5/blobs/<digest>`. Downloading it also removes Gemma 3 4B, the model earlier versions used, to give its space back.

- **Space first.** The app checks for 2.9 GB free before it starts.
- **Only a whole file is used.** The download lands in a `.part` file and is moved into place only when its size matches.
- **Keep the app open while it downloads.** Wi-Fi is best.
- **Remove it** in the same place. Erasing everything removes it too.
- **"Write my brief" waits for it.** The button stays disabled until the model is on the phone.

**Memory and speed.** Qwen 3.5 keeps full attention on only one layer in four, so the long context is cheap and the model needs about 3 GB while it's loaded. The app asks iOS for the increased-memory-limit and extended-virtual-addressing entitlements, set in `app/app.json`, so it can hold that. The model is unloaded 3 minutes after its last use. Expect a brief to take a minute or two on a recent iPhone.

**Fitting the prompt.** The prompt uses Qwen's ChatML format, with OS's instructions as the system turn and thinking turned off, so the model writes the brief straight away. The answer can be up to 3,000 tokens. If your tool data is too long for the rest of the context, it's trimmed evenly across sources, oldest items first, so the prompt and the answer always fit.

How a brief is written:

1. **Needs the model.** Without it no brief is written, and the app says: "Download Qwen 3.5 4B in Settings, under Model, to write a brief." Every brief is ranked by the model; OS never writes an unranked list.
2. **Loads it,** if it isn't loaded already, then writes the brief on the phone.
3. **Otherwise no brief.** If the model fails, the brief isn't written, and the progress sheet says why, such as "the model couldn't be loaded" (remove it and download it again) or "the phone ran out of memory for the model" (close other apps and try again).

The code is in [app/src/core/models.ts](app/src/core/models.ts), [app/src/core/compose.ts](app/src/core/compose.ts) and [app/src/llm.ts](app/src/llm.ts).

## Offline

Everything you've saved is on the phone, so your briefs, updates, goals and schedules are always readable. Once your tools are cached and the model is on the phone, writing a brief works offline. Reading your tools still needs the internet.

- **No internet:** tools you've already read today are reused from the cache. The others are named as failed in the brief, and OS waits an hour before calling them again. The brief itself is still written on the phone.
- **Apple Calendar and Reminders:** read on the phone, so they work offline too.
- **Updates and goals:** saved on the phone at once, with or without a connection.

## Your data

Settings → Your data → "Erase everything on this phone" removes your key, both models, goals, updates, briefs and schedules from the device, and cancels its reminders. It also removes the events and reminders OS added to Apple's apps, leaving the OS calendar and list with anything you added there yourself, and tells you if it couldn't. Your tool connections stay in your Composio account. Manage those at [composio.dev](https://composio.dev). Access to Apple Calendar and Reminders stays until you turn it off in iOS Settings → Privacy & Security.

## Project layout

```
app/              Expo app for iOS and Android.
app/src/core/     What runs a brief: the SQLite store, collectors, Composio calls, prompts and schedules. No AI network calls.
app/src/core/phone.ts    What the core reads from the phone itself, and writes there for goals: calendar events and reminders.
app/src/phone.ts         Apple Calendar and Reminders through EventKit (expo-calendar), iOS only.
app/src/core/models.ts   The on-device model's definition and Qwen's prompt format.
app/src/core/compose.ts  Brief prompts and the composer.
app/src/screens/  The Today, Goals, Schedule and Settings screens, and onboarding.
app/src/core/goals.ts  Goals: their limits, the line a brief reads, and goal reminders.
app/src/core/plan.ts   Placing a brief's signals in free time.
app/src/core/sync.ts   Two-way sync of goals with Apple Calendar and Reminders.
app/src/goals/    The goal card, its form and the Apple sync card.
app/src/glance.ts      What the widget and the Live Activity show. widgets.ios.tsx draws them.
app/src/background.ts  Reading tools while the app is closed.
app/src/incoming.ts    What the share sheet hands over, as the start of an update.
app/native/       The Siri and Shortcuts actions. app/modules/inbox hands what they leave to the app.
app/plugins/      Changes to the generated Xcode project.
app/src/ui.tsx    The Lumen theme: colours, fonts and shared controls.
app/src/llm.ts    The model's download, storage and llama.rn runtime, and shared download state.
app/src/ModelDownload.tsx  The model download, in Settings and onboarding.
app/src/core/voice.ts  Phonon's voices, and the text a brief is read from.
app/src/speech.ts      Phonon on the phone: download and playback. VoiceControls.tsx has the listen button.
```

- **The brief's layout** is the template in [app/src/core/compose.ts](app/src/core/compose.ts), and [app/src/parseBrief.ts](app/src/parseBrief.ts) reads it back for the Today screen. Change both together.
- **To add a tool,** add an entry to `COMPOSIO_TOOLKITS` in [app/src/core/collectors.ts](app/src/core/collectors.ts), with the Composio toolkit's slug, a name, a category and a description. A tool read on the phone goes in `PHONE_TOOLKITS` instead, reading through the `PhoneData` interface in [app/src/core/phone.ts](app/src/core/phone.ts). A collector only reads, returns short facts rather than raw API responses, and can sum up what it read in a sentence or two. Settings places it in its category, A to Z, on its own.

## Development

```bash
npm test
npm run typecheck
```

`npm run setup` also turns on a commit check that blocks `.env` files, databases, and anything that looks like an API key.

`npm test` runs the app tests (`node:test` through `tsx`). The core's store runs on `node:sqlite` in the tests and on `expo-sqlite` on the phone, with the same SQL.

The CI workflow in `.github/workflows/ci.yml` runs the same two checks on every pull request and every push to `main`, on Node 22 and 24. Run both locally first; it's quicker.

## Contributing

Issues and pull requests are welcome. Please:

- Run `npm run setup` once, so the commit check is on.
- Keep `npm test` and `npm run typecheck` passing, and add a test for new behaviour.
- Keep tool reads within the once-a-day budget, and never add write operations to a collector.
- Never include real keys, `.env` files, databases or briefs, even in issues.

Reporting a security problem? See [SECURITY.md](SECURITY.md).

## Current limits

- One person per phone. Briefs don't sync between devices.
- No web app. A browser has no safe place to keep your API keys.
- Scheduled briefs are written when you open the app or its reminder, not in the background. Background refresh only reads your tools, and only when iOS lets it.
- Up to 5 open goals. The reminder to send a drafted message is set for the next morning only, each time the app opens.
- Android builds haven't been tested yet. iOS has.
- The app needs a development or store build (`npm run ios`), since the model and the voice are native modules. It doesn't work in Expo Go.
- A brief takes a minute or two on the phone. The model needs about 3 GB of memory while it writes, so it wants a phone with 6 GB of RAM or more.
- A 4B model can misjudge what matters, so glance at the noise before ignoring it.
- No brief is written until the model is downloaded (2.6 GB).
- Reading aloud is iOS only (iOS 18 or newer), and English only.
- Google Drive, Trello, Jira and GitLab haven't been tried on real accounts yet, and neither have Calendly and HubSpot with real bookings or deals. Salesforce, ClickUp, Microsoft To Do, Microsoft Teams, Zoom and Sentry are new and untested on real accounts, and Composio's default sign-in may not grant what some of them need to read, such as Teams chats or Sentry events. A tool that fails is named in the brief.
- A brief covers one day: its meetings, tasks due by then, and the last 24 hours of email, chat and edits. A task without a due date doesn't appear.
- Moving a synced event more than two years ahead shows its goal as removed from Calendar.
- Listening to a brief still reads out items from tools you've turned off since it was written.
- You can select the tools listed above. Other Composio tools need a collector first.
- Apple Calendar and Apple Reminders are iPhone only. Android has no Reminders, and its calendar isn't read yet.
- Apple Notes can't be read or written: iOS gives apps no way to. Sharing a goal there makes a copy, and a shortcut can hand a note's text to OS.
- Siri, the widget, the Live Activity, planning the day, sharing to OS, emailing a draft from the app and background refresh are iPhone only.
- Apple sync runs while the app is open, so a reminder ticked in Apple's app shows in OS the next time you open it.
- OS never disconnects your accounts. Manage those at [composio.dev](https://composio.dev).

## License

[MIT](LICENSE)

The app uses Hallmark's [Lumen](https://www.usehallmark.com/themes/lumen/) theme and bundles the [Instrument Serif](https://fonts.google.com/specimen/Instrument+Serif), [Geist](https://fonts.google.com/specimen/Geist) and [Geist Mono](https://fonts.google.com/specimen/Geist+Mono) fonts, under the SIL Open Font License.
