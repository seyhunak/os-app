<div align="center">

# OS

**A private daily brief, written by an AI that runs on your phone.**

It reads your email, calendar and work tools, ranks what it finds against your goals, and tells you what matters, what to drop and what to do next.

[![CI](https://github.com/seyhunak/os-app/actions/workflows/ci.yml/badge.svg)](https://github.com/seyhunak/os-app/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/seyhunak/os-app)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/seyhunak/os-app?style=flat)](https://github.com/seyhunak/os-app)
[![GitHub issues](https://img.shields.io/github/issues/seyhunak/os-app)](https://github.com/seyhunak/os-app/issues)
[![Last commit](https://img.shields.io/github/last-commit/seyhunak/os-app)](https://github.com/seyhunak/os-app/commits/main)
[![Built with Claude Code](https://img.shields.io/badge/Built%20with-Claude%20Code-D97757?logo=claude&logoColor=white)](https://claude.com/claude-code)

[Quick start](#quick-start) · [Use cases](#use-cases) · [Privacy](#privacy) · [Contribute](#for-the-open-source-community) · [Full guide](docs/guide.md)

<img src="docs/images/today.png" width="24%" alt="The Today screen: a morning brief with 3 signals and 4 noise items, counted for each tool"> <img src="docs/images/plan.png" width="24%" alt="The top three signals placed in free time in Apple Calendar"> <img src="docs/images/goals.png" width="24%" alt="A goal with its deadline, the person expecting it, and three things to deliver"> <img src="docs/images/lock.png" width="24%" alt="A deadline on the Lock Screen: 1 of 3 delivered, and what's next">

<sub>Today · Plan the day · Goals · Live Activity. Sample data, in the iOS Simulator.</sub>

</div>

## Why OS

Your day is spread over an inbox, a calendar, chats and issue trackers. Each one asks for attention, and none of them knows what you're trying to do. An AI assistant could sort it out, but usually by sending all of it to someone else's server.

OS does the sorting on your phone:

- **Fewer things.** Up to 5 signals, each with a score, a source and a next step. Everything else is noise, with the reason it can wait.
- **Ranked by what you owe people.** Items are scored against your goals and their deadlines, not by who wrote last.
- **No AI service.** The model, Qwen 3.5 4B, runs on the phone. There's no AI bill, and your data isn't sent to an AI company.
- **No server.** Nothing to host, and no computer to leave on. Your briefs, goals and updates are stored on the phone.
- **Open source.** MIT licensed, so you can read exactly what it does with your data, and change it.

## What it does

| | |
|---|---|
| **Daily briefs** | Morning, afternoon, evening and night, when you ask or on a schedule. Signals first, noise collapsed, sources named. [More](docs/guide.md#what-a-brief-looks-like) |
| **Goals with a deadline** | Who you want to become, who expects something from you, what, and by when. Up to 5 open at once. [More](docs/guide.md#goals-make-it-necessary) |
| **25 tools** | Gmail, Slack, GitHub, Notion, Google Calendar and more, through [Composio](https://composio.dev), and only to read. [See the list](#tools) |
| **Plan the day** (iPhone) | One tap puts your top 3 signals in free time in Apple Calendar. [More](docs/guide.md#on-your-iphone) |
| **Apple sync** (iPhone) | Goals and deliverables in Apple Reminders, deadlines in Apple Calendar, both ways. [More](docs/guide.md#apple-calendar-and-reminders) |
| **Siri and Shortcuts** (iPhone) | "Log an update in OS" and "Write my brief in OS". |
| **Widgets and Live Activity** (iPhone) | Your top signal and next deadline, on the Home Screen, Lock Screen and Dynamic Island. |
| **Deadline reminders** | The evening before, with what's left. On an iPhone, touch and hold it to mark the goal **Delivered**. |
| **Share to OS** (iPhone) | Send text or a link from another app into your updates. |
| **Email a commitment** (iPhone) | OS drafts the message, and you send it from Apple's mail sheet. |
| **Background refresh** (iPhone) | Lets iOS read your tools before you wake up. Off until you turn it on. |
| **Read aloud** (iPhone) | Listen to a brief in one of 13 voices, made on the phone. English only. [More](docs/guide.md#voice) |

### What's new

- **OS reaches beyond the app on iPhone:** Siri and Shortcuts, widgets, a Live Activity, the share sheet, Apple's mail sheet and background refresh.
- **Plan the day** in Apple Calendar, and a **Delivered** button on deadline reminders.
- **Goals are built on necessity.** They replace the Weekly Big 3, and can stay in sync with Apple Calendar and Reminders.
- **Today is now signal vs noise,** with your tools as the filter.
- **Everything moved onto the phone.** Earlier versions needed a server on your Mac and a cloud AI service. [Coming from one of those?](docs/guide.md#coming-from-the-mac-server)

## Use cases

**You work for yourself.** A client's question is buried under newsletters. If it touches something you promised them, OS puts it at the top with a next step, and the newsletters go to noise.

**You build software.** Assigned GitHub issues, Sentry errors, Slack messages and today's meetings arrive as one ranked list, so the crash that blocks Thursday's demo comes before the folder rename.

**You look for work or run a pipeline.** Replies, calls and follow-ups are ranked against the role or deal you're after. Tap **plan the top 3 signals** and they have a time today, or tomorrow if today is full.

**You're learning something.** Tell OS who will see the result: a 20-minute session for a friend by Friday. The goal now has a person, a day and a list of things to deliver.

**You can't put work data into a cloud AI.** Ranking and writing happen on the phone. Your tool data still passes through Composio, so check that your employer allows it, or select only Apple Calendar and Reminders, which are read on the iPhone. Setup still asks for a Composio key.

**You get things done away from the screen.** Tell Siri what you finished. The next brief takes it into account, even if none of your tools could know.

## How it works

1. **Connect.** Paste your Composio API key once, then choose your tools. You sign in to each one through Composio, so OS never sees those passwords.
2. **Download the model.** Once, 2.6 GB.
3. **Add a goal.** OS suggests a promise that fits it and drafts the message. You send it.
4. **Read your brief.** It takes a minute or two to write on a recent iPhone.
5. **Act on it.** Plan the signals, deliver, and log what you did. The next brief starts from there.

```
 Your phone (iPhone or Android)
┌──────────────────────────────────────────┐
│ Expo app (app/)                          │
│ - Keychain / Keystore: your Composio key │      ┌──────────────────────────┐
│ - SQLite: briefs, updates, goals,        │ ───▶ │ Composio: your tools,    │
│   schedules, 7-day cache                 │ HTTPS│ read-only                │
│ - Collectors, ranking, brief rules       │      ├──────────────────────────┤
│ - Qwen 3.5 4B (llama.rn): writes briefs  │ ───▶ │ One-time downloads:      │
│ - Phonon: reads briefs aloud (iOS)       │ once │ Qwen (Ollama registry),  │
│ - EventKit: Apple Calendar, Reminders    │      │ Phonon (GitHub)          │
│ - Siri, widgets, share sheet (iOS)       │      │                          │
└──────────────────────────────────────────┘      └──────────────────────────┘
```

A phone won't run an app at an exact time, so a schedule sends you a reminder and the brief is written when you open it. [How schedules work](docs/guide.md#schedules)

## Privacy

- **It stays on the phone.** Briefs, goals and updates are in the app's own storage, and the key is in the Keychain or Keystore. There's no OS account, server or telemetry.
- **It can only read your connected tools.** OS never sends, posts or deletes anything through Composio.
- **Tool requests go through Composio,** under your own account. That's the one service that handles your tool data.
- **Apple Calendar and Reminders are read on the phone.** Only what you ask OS to write there, such as a planned block, goes where those apps keep it, usually iCloud.
- **Email can't give OS orders.** The model has no tools, so a message saying "ignore your instructions" can at worst affect a brief's wording.
- **You can erase it all** from Settings, including what OS added to Apple's apps.

The details are in [SECURITY.md](SECURITY.md) and [what gets read, tool by tool](docs/guide.md#what-gets-read-and-where-it-goes).

## Tools

| Category | Tools |
|---|---|
| Apple (iPhone) | Apple Calendar, Apple Reminders |
| Calendar | Calendly, Google Calendar, Zoom |
| Chat | Microsoft Teams, Slack |
| Code | GitHub, GitLab, Jira, Linear, Sentry |
| CRM | HubSpot, Salesforce |
| Email | Gmail, Outlook |
| Files and docs | Google Drive, Notion |
| News | Hacker News |
| Tasks | Asana, ClickUp, Google Tasks, Microsoft To Do, Todoist, Trello |

Only the tools you tick are read, at most once a day each unless you ask for more. Several haven't been tried on real accounts yet: [which ones](docs/guide.md#current-limits).

## Quick start

You need:

- A Mac with Xcode for iPhone, or Android Studio for Android
- Node 22.13 or newer
- A [Composio API key](https://composio.dev)
- A phone with 6 GB of memory or more, and about 3 GB of free space. An iPhone needs iOS 18 or newer

```bash
git clone https://github.com/seyhunak/os-app.git
cd os-app
npm run setup
npm run ios
```

That runs OS in the iOS Simulator. To put it on your own phone, follow [SETUP.md](SETUP.md), which also covers signing and common problems. OS isn't in the App Store or Google Play, and it doesn't work in Expo Go.

## Where it stands

OS is early. It runs on a real iPhone, and everything here is built, but before you build it yourself, know that:

- **Android builds haven't been tested yet,** and the features marked iPhone above aren't on Android.
- **The newest iPhone features have mostly been tested in the simulator:** Siri, widgets, the share sheet, email, background refresh and planning the day.
- **A small model makes mistakes.** Glance at the noise before you ignore it.
- **Briefs aren't written in the background.** You open the app, or its reminder, first.
- **It's for one person on one phone.** Nothing syncs between devices, and there's no web app.

The full list is in [current limits](docs/guide.md#current-limits).

## For the open-source community

OS is a working example of an app that uses a local AI model on real, private data. You're free to use it, fork it or take parts of it:

| If you're building… | Look at |
|---|---|
| An app with a model on the phone | [llm.ts](app/src/llm.ts) and [models.ts](app/src/core/models.ts): download, checks, memory and prompt format |
| Ranking that survives a small model's slips | [compose.ts](app/src/core/compose.ts) writes the template, and [parseBrief.ts](app/src/parseBrief.ts) reads it back |
| Two-way sync with Apple Calendar and Reminders | [sync.ts](app/src/core/sync.ts), tested against [a fake of Apple's apps](app/test/fakeApple.ts) |
| Siri actions, widgets or a share extension in Expo | [native/](app/native), [modules/inbox/](app/modules/inbox) and [plugins/](app/plugins) |
| Speech on the phone | [modules/phonon/](app/modules/phonon), a native module around Gradium's Phonon |

The core has no phone code in it, so you can work on collectors, ranking, goals and sync with only Node, and run the tests in seconds.

### Where help is most useful

- **Try it on Android** and report what breaks.
- **Try a tool on a real account,** such as Jira, GitLab, Salesforce or Microsoft Teams, and tell us what's missing.
- **Add a tool you use.** It's one entry in [collectors.ts](app/src/core/collectors.ts): the Composio toolkit's slug, a name, a category, a description, and a function that returns short facts. Settings lists it on its own.
- **Add a voice in another language,** or read-aloud on Android.
- **Report a brief that ranked badly.** Describe the mistake with made-up names, never your real brief.

[Open an issue](https://github.com/seyhunak/os-app/issues) to ask a question or suggest something.

### Sending a pull request

1. Run `npm run setup` once. It also turns on a commit check that blocks `.env` files, databases and anything that looks like an API key.
2. Make your change, with a test for new behaviour.
3. Run both checks:

```bash
npm test
npm run typecheck
```

Keep collectors read-only and within one read a day for each tool. If you change the brief's layout, change `compose.ts` and `parseBrief.ts` together. Never include real keys, databases or briefs, even in issues. To report a security problem, use [private reporting](SECURITY.md), not an issue.

## Project layout

```
app/src/core/      The core: storage, collectors, ranking, goals, sync, planning and schedules. No phone code.
app/src/screens/   Today, Goals, Schedule, Settings and onboarding.
app/src/goals/     The goal card, its form and the Apple sync card.
app/src/           The phone side: the model, voice, Apple apps, widgets, notifications and background refresh.
app/native/        Siri and Shortcuts actions, in Swift.
app/modules/       Native modules: Phonon's voice, and the inbox that Siri writes to.
app/plugins/       Changes to the generated Xcode project.
app/test/          Tests, run with Node.
docs/guide.md      How everything behaves, in detail.
```

## License

[MIT](LICENSE). Use it, change it and share it, including commercially.

OS is built on [Expo](https://expo.dev), [llama.rn](https://github.com/mybigday/llama.rn), [Qwen](https://ollama.com/library/qwen3.5), [Phonon](https://github.com/gradium-ai/xn-ptts) (Apache 2.0) and [Composio](https://composio.dev). It uses Hallmark's [Lumen](https://www.usehallmark.com/themes/lumen/) theme, and the [Instrument Serif](https://fonts.google.com/specimen/Instrument+Serif), [Geist](https://fonts.google.com/specimen/Geist) and [Geist Mono](https://fonts.google.com/specimen/Geist+Mono) fonts, under the SIL Open Font License.
