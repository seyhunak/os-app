# Security

Please report vulnerabilities through [GitHub's private reporting](https://github.com/seyhunak/os-app/security/advisories/new), not in a public issue.

## How your data is protected

- **Your data is kept on your phone.** There's no OS server. Your briefs, updates, goals, schedules and the 7-day cache of what was read are in the app's own SQLite database, protected by the phone's storage encryption and app sandbox. Like other apps' data, it's included in the phone's own backups, such as iCloud Backup, if you have them on.
- **Your API key.** Your Composio key, the only one the app uses, is kept in the iOS Keychain or Android Keystore, where other apps can't read it. The app shows only its last 4 characters. On an iPhone it's locked to that phone, so a backup can't carry it to another: after moving to a new iPhone, paste it again.
- **On the network.** The app talks to Composio (`backend.composio.dev`) to read your tools. It also downloads two files when you ask for them: the model that writes briefs, from Ollama's registry (`registry.ollama.ai`), and the Phonon voice, from GitHub (`github.com`). All of it is over HTTPS, and those downloads send nothing of yours. The app sends no telemetry.
- **What leaves the phone.** Tool requests go to Composio under your own account, and only read. No AI service is used: briefs are written and read aloud by models on the phone, so your goals, updates and what was read aren't sent to one. Meeting links, passcodes and common token formats are removed from tool data before it's stored. A goal or message you share goes only where you send it.
- **No microphone.** The app has no dictation and never asks for the microphone.
- **Apple Calendar and Reminders.** What OS reads there goes only to the model on the phone. If you turn on Apple sync in the Goals tab, OS writes your deadlines and deliverables there, with the names of the people expecting them, in a calendar and a list of its own. Those apps then store them by your own settings, which usually means iCloud. OS only changes or deletes items that carry its marker.
- **Erasing.** Settings → Your data → "Erase everything on this phone" removes your key, all saved data and the downloaded models, cancels reminders, and removes the events and reminders OS added to Apple's apps. The empty OS calendar and list stay, and the app tells you if anything else couldn't be removed. **Erase before you delete the app:** deleting it removes its data, but iOS can keep the key in the Keychain, and what OS added to Apple's apps stays.
- **Untrusted content.** Email and other tool data is kept apart from the model's instructions, and the model has no tools. Brief text renders without live links.
