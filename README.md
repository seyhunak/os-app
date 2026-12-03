# OS

[![CI](https://github.com/seyhunak/os-app/actions/workflows/ci.yml/badge.svg)](https://github.com/seyhunak/os-app/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/seyhunak/os-app)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/seyhunak/os-app?style=flat)](https://github.com/seyhunak/os-app/stargazers)
[![GitHub issues](https://img.shields.io/github/issues/seyhunak/os-app)](https://github.com/seyhunak/os-app/issues)
[![Last commit](https://img.shields.io/github/last-commit/seyhunak/os-app)](https://github.com/seyhunak/os-app/commits/main)
[![Built with Claude Code](https://img.shields.io/badge/Built%20with-Claude%20Code-D97757?logo=claude&logoColor=white)](https://claude.com/claude-code)

A short daily brief from your own tools: what matters, what to drop, and what to do next.

OS reads your email, calendar and work tools through [Composio](https://composio.dev), ranks what it finds against your goals with an AI model that runs on the phone itself, Gemma 3 4B, and writes a brief on a schedule you choose. It runs entirely on your iPhone or Android phone. There's no server to run, no Mac or VPN to keep on, and no AI service to pay for.

**Fewer things. Better choices. More execution. Clear evidence.**

Its **Goals** tab adds [WOOP](#goals-woop), a research-backed way to turn one weekly wish into an if-then plan in under five minutes, with AI that predicts what will get in your way and reminds you when it usually does.

## Architecture

```
 Your phone (iPhone or Android)
┌──────────────────────────────────────────┐
│ Expo app (app/)                          │
│ - Keychain / Keystore: your Composio key │      ┌──────────────────────────┐
│ - SQLite: briefs, ledger, goals, WOOPs,  │ ───▶ │ Composio: your tools,    │
│   schedules, 7-day pull cache            │ HTTPS│ read-only                │
│ - local reminders: briefs and WOOP plans │      ├──────────────────────────┤
│ - brief rules, collectors, ranking       │ ───▶ │ One-time downloads:      │
│ - Gemma 3 4B (llama.rn): writes briefs   │ once │ Gemma (Ollama registry), │
│ - Phonon: reads briefs aloud (iOS)       │      │ Phonon (GitHub)          │
└──────────────────────────────────────────┘      └──────────────────────────┘
```

- **Everything is on the phone.** The app holds your Composio key in the system keychain and keeps its data in SQLite on the device. Its core (`app/src/core/`) reads your tools, writes briefs and keeps the once-a-day budget.
- **The AI runs on the phone too.** Briefs and WOOP suggestions are written by Gemma 3 4B, running on the phone's GPU. Nothing you read or write goes to an AI service. See [The AI model](#the-ai-model).
- **One service, over HTTPS.** The phone calls Composio's REST API to read your tools. The only other connections are the one-time model downloads: Gemma from Ollama's registry, and the Phonon voice from GitHub.
- **Schedules use reminders.** A phone can't run a job at an exact time, so at each scheduled time you get a notification, and the brief is written when you open it or the app. See [Schedules](#schedules).

## How it works

1. **Authorize Composio.** The app opens Composio in your browser, and you paste your API key once. Composio has no sign-in that can hand a key to an app. It handles sign-in to your tools, so OS never sees those passwords.
2. **Choose your tools.** 23 tools in 8 categories, from Gmail and Google Calendar to Jira, Salesforce and Hacker News (see [What gets read](#what-gets-read-and-where-it-goes)). Only the tools you select are read; the rest are skipped, even if they're connected in Composio.
3. **Get a brief.** An AI model picks the 3 things to do first, scores each item against this week's goal, set in the Goals tab, and drops the noise. The model runs on your phone, so download it once in Settings → Model or at the end of onboarding (2.5 GB).
4. **Set your goal.** In the Goals tab, write this week's WOOP: a wish, its best outcome, the obstacle inside you, and an if-then plan. Every brief ranks against it.
5. **Choose a schedule.** Pick morning, afternoon, evening or night briefs, the time and the days. At that time the phone reminds you, and the brief is written when you open it.

## What a brief looks like

There are four kinds of brief: morning, afternoon, evening and night. Every brief opens with a greeting for its kind (good morning, good afternoon, good evening or good night) and the date and time it was written. Then, in this order:

1. **Focus:** the 3 most important things to do, drawn from your goals and your tools together, each with its source, the goal it moves, what "done" looks like, and the time slot it sits in. A step that comes from a goal alone, with no tool item behind it, shows "Goals" as its source.
2. **Day plan:** the whole day in 8 to 14 time blocks, from 07:00 to 00:00, each matched to the energy it needs. The last block, ending at 00:00, closes the day. Blocks before the brief was written show what that time was for; the work still to do goes from then on. Deep work such as studying a language, writing or coding goes in your sharpest hours; light work and short replies go in your dip; calls and collaboration go in steady hours or your second wind. Which hours those are comes from your energy peak in Settings. Calendar events keep their real times and are marked fixed. If an update says how you slept or feel today, the plan follows that instead. On today's brief, the block happening now is highlighted with the current time and moves along each minute. Between blocks the next one is marked, and blocks already over are dimmed.
3. **Signals:** items scored from 0 to 100 against your goals, highest first, each with its source and the goal it serves. Only items scoring 60 or more are signals (80 or more is critical). Shown open.
4. **Noise:** what scored under 60, with its source, its score and why it was left out. It starts collapsed.
5. **Goal progress:** the health of each goal (on track, needs attention, at risk or no evidence), the evidence for it and its next action. The heading sums it up, such as "2 on track, 1 at risk".
6. **Sources:** every tool you selected, with a sentence or two on what it added up to, how many items it had, and whether it was read today, reused from the cache or failed.

A second section carries over to the next brief:

- **Note for next brief:** what the next brief should pick up first. It's passed on automatically.
- **Latest updates:** the 3 newest updates in your ledger, and how many you've logged since this brief was written.

What each kind is for:

| Kind | Focus | Day plan | Reads your tools |
|---|---|---|---|
| Morning | The 3 most important things to do today | All of today, 07:00–00:00, hardest work in the sharp hours ahead | Yes, once a day |
| Afternoon | What to finish before the day ends, given what has moved | All of today, 07:00–00:00: the morning as it went, then the rest | Reuses today's data, or reads if there's none |
| Evening | What to close today or start with tomorrow | All of today, 07:00–00:00, a light evening closing at 00:00 | No, uses the day's data |
| Night | The 3 things to start with tomorrow | All of tomorrow, 07:00–00:00 | No, uses the day's data |

Older briefs, written before this layout, still open. They show the sections they have.

Tap **Update** at the top of the app any time to log what you've done. Updates go into a ledger, which can only be added to. Each brief reads only the updates logged since the last AI-written brief (at most 10), and carries what still matters forward in its short "Note for Next Brief", so your signals and goal status reflect work your tools can't see without resending old updates.

## The Today screen

- **The latest brief** fills the screen, laid out as above.
- **New brief** has a button for each kind. The one that fits the time of day is highlighted: morning until 12:00, afternoon until 17:00, evening until 21:00, then night.
- **Refetch tools, then write** reads your tools again before writing, for when something just changed. Late in the day it writes an afternoon brief, since evening and night briefs never read.
- **Earlier briefs** lists the ones before it. Tap one to read it, swipe one left to delete it, or use **delete all**, which keeps the brief you're reading.
- **Update**, at the top of every screen, logs what you've done.

## Goals (WOOP)

The Goals tab is for one wish a week, set with **WOOP**: Wish, Outcome, Obstacle, Plan, from Gabriele Oettingen's research on mental contrasting. Picturing success alone tends to sap the drive to act. Picturing it, then naming the obstacle inside you, then deciding what you'll do when it shows up, is what moves people.

1. **Wish:** one specific goal for this week.
2. **Outcome:** picture the best result, with a 30-second countdown.
3. **Obstacle:** name what inside you will get in the way, such as fatigue or distraction. It's the loudest step, because it's the one people skip, and you can't save without it.
4. **Plan:** the app writes "If [obstacle], then I will…" and you finish it.

The flow is always dark, one field per screen, and a clock counts up to five minutes. Then:

- **Daily check-in.** Did you move the wish forward? Did the obstacle show up? Did you follow your plan? A week strip shows each day.
- **Streaks.** Weeks in a row with a WOOP, your best run, and days in a row with a check-in.
- **Weekly review.** From Friday, mark the week achieved, partly or missed. Past weeks show how often their plan held, next to your top obstacle and best plan.

Once the model is on the phone, it helps at two steps. Without it, the same suggestions come from your own history, worked out in code:

- **Smart obstacle prediction.** Ranks the obstacles that showed up most in past weeks, recent ones first, and the ones your recent updates mention.
- **Plan optimization.** Suggests stronger if-then actions, ranked by how often past plans were used when their obstacle showed up.
- **Contextual reminders.** Your if-then plan arrives as a notification at the time the obstacle tends to hit, such as the evening for fatigue, shifted by your energy peak. A review reminder comes on Sunday evening, and a nudge to set next week's WOOP on Monday morning.

**The Goals tab is the only place for goals.** Every brief ranks against this week's WOOP: its wish is the goal, and when its obstacle usually shows up during the day, the day plan puts your if-then action there. With no WOOP this week, briefs say so and can't rank anything.

**Goals from before WOOP.** The OKRs Settings used to keep, and goals pasted at onboarding, move to the Goals tab once, as **saved wishes**: each OKR becomes its objective, and pasted notes become one wish per line. The WOOP flow offers them as one-tap picks for the week's wish, and you can remove them from the Goals tab. Briefs no longer read them.

How it all works, including the scoring, is in [docs/woop.md](docs/woop.md).

## Settings

- **Energy:** when you're sharpest, which shapes the day plan. Early bird (sharpest 06:00–10:00), Standard (09:00–12:00, the default) or Night owl (16:00–22:00, slow mornings). It's saved as soon as you pick it, and collapses to its name.
- **Tools:** collapses to how many tools you've selected, and starts open when none are. Tap it to expand. Inside, tools are grouped by category, with the categories and the tools in each listed A to Z. Each category shows how many of its tools you've selected, such as "code 2/5". Tick a tool to use it, and connect it through Composio if it isn't connected yet.
- **Keys:** your Composio API key, kept in the phone's Keychain or Keystore. Once set, the section collapses to "Composio connected".
- **Model:** downloads Gemma 3 4B, the model that writes your briefs, and shows its progress. You can remove it here too. Until it's on the phone the section starts open; then it collapses to "Gemma 3 4B · on this phone". See [The AI model](#the-ai-model).
- **Voice:** downloads Phonon, the voice that reads briefs aloud, and picks one of its 13 voices. See [Voice](#voice). Collapses to the voice, such as "Phonon · Phonon".
- **Your data:** what the app stores, and the button that erases it. See [Your data](#your-data).

## Voice

**Reading a brief aloud, on the phone.** A **listen** button sits under each brief's date. Tap it and Gradium's [Phonon](https://github.com/gradium-ai/xn-ptts) 31m (Apache 2.0) reads the brief, without its markdown, links, emoji and scores, through the app's native module. Nothing is sent anywhere.

- **Download once.** Phonon is a 94 MB download in **Settings → Voice**, from the xn-ptts v0.8.0 release on GitHub. Remove it in the same place.
- **Pick a voice.** Choose one of 13 everyday voices in **Settings → Voice**.
- **English only.** Phonon reads English, and needs iOS 18 or newer.
- **No fallback voice.** If Phonon isn't downloaded, the listen button says to download it.
- **iOS only.** Android has no read-aloud for now. Briefs still work there.

There's no dictation. Type your updates and WOOP steps, or use your keyboard's own dictation.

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

| Category | Tool | What OS reads |
|---|---|---|
| Calendar | Calendly | Event names, times and invitee names for bookings this week |
| | Google Calendar | Titles, times and attendee names for the rest of this week (through Sunday), on your primary calendar |
| | Zoom | Topics and times of your meetings this week |
| Chat | Microsoft Teams | The latest message in each chat active in the last 7 days, as plain text |
| | Slack | The 10 latest messages in up to 5 channels you belong to |
| Code | GitHub | Open issues and pull requests assigned to you |
| | GitLab | Open issues and merge requests assigned to you |
| | Jira | Unresolved issues assigned to you |
| | Linear | Your 50 latest issues |
| | Sentry | Unresolved issues assigned to you, seen in the last 14 days |
| CRM | HubSpot | Names, stages, close dates and amounts of open deals |
| | Salesforce | Names, stages, close dates and amounts of open opportunities you own |
| Email | Gmail | Sender, subject, date, unread state and a short preview of your last 5 emails from the last 3 days |
| | Outlook | Sender, subject, date, unread state and a short preview of your last 5 inbox emails from the last 3 days |
| Files and docs | Google Drive | Names and owners of files changed in the last 7 days |
| | Notion | Titles of pages changed in the last 7 days |
| News | Hacker News | AI-related stories from the front page. No account needed |
| Tasks | Asana | Your open tasks and due dates |
| | ClickUp | Open tasks assigned to you, their lists and due dates |
| | Google Tasks | Open tasks, due dates and notes from up to 10 task lists |
| | Microsoft To Do | Open tasks and due dates from up to 10 lists |
| | Todoist | Your open tasks |
| | Trello | Open cards assigned to you and their due dates |

- **Only what you select.** A brief reads the tools you ticked in Settings and nothing else, even if other tools are connected in your Composio account.
- **Read-only.** OS only calls read operations. It can't send, post or delete anything.
- **Stored on your phone.** Summaries are cached in the app's SQLite database for 7 days. Briefs and your updates stay until you delete them or erase the app's data in Settings.
- **Never sent to an AI service.** Those summaries, your goals, your recent updates and the last brief's note go only to the model on your phone. Reading a brief aloud runs on the phone too.
- **Downloads, not uploads.** The model and the voice are downloaded once, from Ollama's registry and GitHub. Nothing of yours is sent with those requests.
- **Sent to Composio.** The phone's tool requests go to Composio, under your own account.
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

- **One read per tool per day.** The first morning brief reads your tools, and later briefs reuse that data. "Refetch" is the only way to read again.
- **No extra Composio calls.** Your list of connected accounts is also kept for a day, so a fully cached brief or opening Settings calls nothing. A tool that fails is left alone for an hour.
- **Evening and night briefs never read.** They use the day's data, so schedule a morning brief as well.
- **A rate limit stops that tool until tomorrow.** OS doesn't retry.
- **No invented data.** Which tools were read and how each one went comes from code, not from the AI, and a failed or unconnected tool is named in the brief. The model is told to write "insufficient evidence" rather than guess.
- **Summaries, not lists.** Each source gets a sentence or two from the AI. If it skips one, OS writes a plain one from the data.
- **Email is treated as untrusted.** The model has no tools, so a message saying "ignore your instructions" can't make OS do anything. At worst it could influence the wording of a brief.

## The AI model

Your briefs and the WOOP suggestions (obstacle predictions and stronger plans) are written by a model that runs on your phone. Nothing you read or write goes to an AI service, and there's no key, account or bill. OS is meant to stay usable for open-source developers and users, with no paid service needed for the AI. (Earlier versions used OpenRouter; an old key saved on the phone is deleted on startup.)

| | |
|---|---|
| Model | `gemma3:4b` from Ollama's registry: the same GGUF file `ollama pull gemma3:4b` fetches, text only |
| Weights | Q4_K_M, 2,499,012,288 bytes (2.5 GB) |
| Pinned by | `sha256:f06e91e18fc74295d0c781bf91622508c75655e2c18ed869d52447ffe1e667e1` |
| Runtime | llama.cpp through [llama.rn](https://github.com/mybigday/llama.rn), on the GPU (Metal on iPhone) |
| Context | 16,384 tokens |

**Downloading it.** Go to **Settings → Model**, or the last onboarding step, and tap download. The file comes from `https://registry.ollama.ai/v2/library/gemma3/blobs/<digest>`.

- **Space first.** The app checks for 2.8 GB free before it starts.
- **Only a whole file is used.** The download lands in a `.part` file and is moved into place only when its size matches.
- **Keep the app open while it downloads.** Wi-Fi is best.
- **Remove it** in the same place. Erasing everything removes it too.
- **"Write my brief" waits for it.** The button stays disabled until the model is on the phone.

**Memory and speed.** Gemma 3's sliding-window attention keeps the long context cheap, so the model needs about 3 GB while it's loaded. The app asks iOS for the increased-memory-limit and extended-virtual-addressing entitlements, set in `app/app.json`, so it can hold that. The model is unloaded 3 minutes after its last use. Expect a brief to take a minute or two on a recent iPhone.

**Fitting the prompt.** The prompt uses Gemma's chat format, with OS's instructions opening your turn. The answer can be up to 3,000 tokens. If your tool data is too long for the rest of the context, it's trimmed evenly across sources, oldest items first, so the prompt and the answer always fit.

How a brief is written:

1. **Needs the model.** Without it no brief is written, and the app says: "Download Gemma 3 4B in Settings, under Model, to write a brief." Every brief is ranked by the model; OS never writes an unranked list.
2. **Loads it,** if it isn't loaded already, then writes the brief on the phone.
3. **Otherwise no brief.** If the model fails, the brief isn't written, and the progress sheet says why, such as "the model couldn't be loaded" (remove it and download it again) or "the phone ran out of memory for the model" (close other apps and try again).

The WOOP suggestions use the same model. Without it, they come from your own history instead.

The code is in [app/src/core/models.ts](app/src/core/models.ts), [app/src/core/compose.ts](app/src/core/compose.ts) and [app/src/llm.ts](app/src/llm.ts).

## Offline

Everything you've saved is on the phone, so your briefs, updates, goals and schedules are always readable. Once your tools are cached and the model is on the phone, writing a brief works offline. Reading your tools still needs the internet.

- **No internet:** tools you've already read today are reused from the cache. The others are named as failed in the brief, and OS waits an hour before calling them again. The brief itself is still written on the phone.
- **Updates and goals:** saved on the phone at once, with or without a connection.

## Your data

Settings → Your data → "Erase everything on this phone" removes your key, both models, goals, WOOPs and check-ins, updates, briefs and schedules from the device, and cancels its reminders. Your tool connections stay in your Composio account. Manage those at [composio.dev](https://composio.dev).

## Project layout

```
app/              Expo app for iOS and Android.
app/src/core/     What runs a brief: the SQLite store, collectors, Composio calls, prompts and schedules. No AI network calls.
app/src/core/models.ts   The on-device model's definition and Gemma's prompt format.
app/src/core/compose.ts  Brief prompts, the composer and askSmall for WOOP suggestions.
app/src/screens/  The Today, Goals, Schedule and Settings screens, and onboarding.
app/src/core/woop.ts  WOOP: weeks, streaks, predictions, plan scores, reminders and AI prompts.
docs/             Design notes, such as docs/woop.md.
app/src/ui.tsx    The Lumen theme: colours, fonts and shared controls.
app/src/llm.ts    The model's download, storage and llama.rn runtime, and shared download state.
app/src/ModelDownload.tsx  The model download, in Settings and onboarding.
app/src/core/voice.ts  Phonon's voices, and the text a brief is read from.
app/src/speech.ts      Phonon on the phone: download and playback. VoiceControls.tsx has the listen button.
```

- **The brief's layout** is the template in [app/src/core/compose.ts](app/src/core/compose.ts), and [app/src/parseBrief.ts](app/src/parseBrief.ts) reads it back for the Today screen. Change both together.
- **To add a tool,** add an entry to `TOOLKITS` in [app/src/core/collectors.ts](app/src/core/collectors.ts), with the Composio toolkit's slug, a name, a category and a description. A collector only reads, returns short facts rather than raw API responses, and can sum up what it read in a sentence or two. Settings places it in its category, A to Z, on its own.

## Development

```bash
npm test
npm run typecheck
```

`npm run setup` also turns on a commit check that blocks `.env` files, databases, and anything that looks like an API key.

`npm test` runs the app tests (`node:test` through `tsx`). The core's store runs on `node:sqlite` in the tests and on `expo-sqlite` on the phone, with the same SQL.

The CI workflow in `.github/workflows/ci.yml` runs the same two checks, but it's turned off to save GitHub Actions minutes. Run both locally before merging.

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
- Scheduled briefs are written when you open the app or its reminder, not in the background.
- One WOOP a week. WOOP reminders are set for the days ahead each time the app opens, so a phone left closed for over a week gets no reminders until it's opened again.
- Android builds haven't been tested yet. iOS has.
- The app needs a development or store build (`npm run ios`), since the model and the voice are native modules. It doesn't work in Expo Go.
- A brief takes a minute or two on the phone. The model needs about 3 GB of memory while it writes, so it wants a phone with 6 GB of RAM or more.
- A 4B model can misjudge goal status, so check it before acting.
- No brief is written until the model is downloaded (2.5 GB).
- Reading aloud is iOS only (iOS 18 or newer), and English only.
- Google Drive, Trello, Jira and GitLab haven't been tried on real accounts yet, and neither have Calendly and HubSpot with real bookings or deals. Salesforce, ClickUp, Microsoft To Do, Microsoft Teams, Zoom and Sentry are new and untested on real accounts, and Composio's default sign-in may not grant what some of them need to read, such as Teams chats or Sentry events. A tool that fails is named in the brief.
- Calendars cover this week only, through Sunday, so next week's meetings don't appear until Monday. Email covers your last 5 from the last 3 days.
- You can select the tools listed above. Other Composio tools need a collector first.
- OS never disconnects your accounts. Manage those at [composio.dev](https://composio.dev).

## License

[MIT](LICENSE)

The app uses Hallmark's [Lumen](https://www.usehallmark.com/themes/lumen/) theme and bundles the [Instrument Serif](https://fonts.google.com/specimen/Instrument+Serif), [Geist](https://fonts.google.com/specimen/Geist) and [Geist Mono](https://fonts.google.com/specimen/Geist+Mono) fonts, under the SIL Open Font License.
