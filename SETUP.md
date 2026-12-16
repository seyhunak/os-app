# Setting up OS on your phone

OS runs entirely on your iPhone or Android phone. You build it once from this repo onto your phone, and after that it needs nothing else: no server, no Mac left running, no Tailscale.

You need:

- Node 22.13 or newer, to build the app
- Xcode and an Apple ID for iPhone, or Android Studio for Android
- A [Composio API key](https://composio.dev)
- About 3 GB free on the phone for the model

## 1. Get the code

```bash
git clone https://github.com/seyhunak/os-app.git
```

```bash
cd os-app
```

```bash
npm run setup
```

## 2. Build it onto your phone

### iOS Simulator

```bash
npm run ios
```

This builds a development version and starts the Expo dev server it needs.

### iPhone

1. Connect your iPhone, unlock it and trust your Mac. Turn on **Settings → Privacy & Security → Developer Mode** if it's offered.
2. Generate the iOS project. Run it again after updating, since the app now uses SQLite, notifications, native modules for the model and the voice, and extensions for the widget and the share sheet:

```bash
cd app && npx expo prebuild --platform ios
```

3. Set up signing. Open `app/ios/OS.xcworkspace` in Xcode, select the **OS** target, and choose your team under **Signing & Capabilities**. Do the same for the **ExpoWidgetsTarget** and **expo-sharing-extension** targets. Generating the project again can clear these, so check them after. If the bundle ID is taken, set `ios.bundleIdentifier` in `app/app.json` to your own, such as `com.yourname.os`, and change the other `dev.osapp.os` identifiers under `plugins` to match, then generate the project again with the command above.
4. Build and install a Release build, which runs on its own without your Mac:

```bash
npx expo run:ios --device --configuration Release
```

5. The first time it opens, iOS may ask you to trust the developer. Go to **Settings → General → VPN & Device Management**.

With a free Apple ID, the app stops opening after 7 days until you build it again. A paid Apple Developer account lasts about a year.

### Android

Android builds haven't been tested yet. You need Android Studio.

```bash
cd app && npx expo run:android --variant release
```

## 3. Set it up in the app

1. **Composio.** Paste your Composio API key. It's checked with Composio, then kept in the phone's Keychain or Keystore.
2. **Tools.** Choose what your brief reads, and connect each tool through Composio. Tools are grouped by category, A to Z, and only the ones you tick are read.
3. **First brief.** Download Qwen 3.5 4B, the model that writes your briefs on the phone (2.6 GB). Keep the app open while it downloads, ideally on Wi-Fi. **Write my brief** turns on once it's there. Then add a goal in the Goals tab. On an iPhone you can also turn on sync with Apple Calendar and Reminders there.
4. **Schedule.** Add a schedule and allow notifications. At each time, the phone reminds you, and the brief is written when you open it. See [Schedules](docs/guide.md#schedules).

## Turning off the old Mac server

Earlier versions ran a server on your Mac and reached it through Tailscale. Update the app on your phone first and open it once, so it imports what it saved from the server. Then, on the Mac:

1. Stop the background service and remove it:

```bash
launchctl bootout "gui/$(id -u)/dev.osapp.server"; rm -f ~/Library/LaunchAgents/dev.osapp.server.plist
```

2. Stop Tailscale from serving it:

```bash
tailscale serve --https=8443 off
```

3. When you're sure the phone has everything, delete the server's data. It holds your keys, so delete it rather than leaving it around. This can't be undone:

```bash
rm -rf ~/.os-app
```

You can uninstall Tailscale from the Mac and your phone too, unless you use it for something else. `app/.env` and its `EXPO_PUBLIC_OS_URL` are no longer read, so you can delete that file.

## Updating OS

From the repo folder:

```bash
git pull
```

```bash
npm run setup
```

Then build onto your phone again, as in step 2. Your data stays on the phone across updates.

## If something goes wrong

| What you see | What to check |
|---|---|
| "Composio didn't accept that key" | Copy the key again from Composio's Settings → Project Settings → API Keys |
| A tool shows as failed in the brief | Reconnect it in Settings → Tools, or at [composio.dev](https://composio.dev). OS waits an hour before trying a failed tool again, unless you tap Refetch |
| "Download Qwen 3.5 4B in Settings, under Model, to write a brief" | The model isn't on the phone yet. Download it in Settings → Model |
| The model download fails, or says it was incomplete | Try again on Wi-Fi, and keep the app open until it finishes |
| "Qwen 3.5 4B needs 2.9 GB free" | Free up space on the phone, then download again |
| "The model couldn't be loaded" | Remove Qwen 3.5 4B in Settings → Model and download it again |
| "The phone ran out of memory for the model" | Close other apps and try again. The model needs a phone with 6 GB of RAM or more |
| A brief takes a long time | That's normal: a brief takes a minute or two on the phone |
| The listen button says to download Phonon | Download it in Settings → Voice. Reading aloud needs iOS 18 or newer |
| No reminder at a scheduled time | Allow notifications for OS in the phone's Settings. The brief is still written the next time you open the app |
| A scheduled brief didn't appear | Schedules write the brief when you open the reminder or the app, not in the background |
| `xcodebuild` fails with a signing error | Choose your team in Xcode, as in the iPhone steps |
| The app won't install on your iPhone | Unlock the phone and try again. The first try sometimes fails |
| `pod install` fails with `Unicode Normalization not appropriate for ASCII-8BIT` | Your shell has no UTF-8 locale. Run the build again with `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8` in front of it |
| The app crashes at start after updating | Run `npx expo prebuild --platform ios` again, then rebuild, since new native modules were added |
