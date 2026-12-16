# Security

Please report vulnerabilities through [GitHub's private reporting](https://github.com/seyhunak/os-app/security/advisories/new), not in a public issue.

## How your data is protected

- **Your data is kept on your phone.** There's no OS server. Your briefs, updates, goals, schedules and the 7-day cache of what was read are in the app's own SQLite database, protected by the phone's storage encryption and app sandbox.
- **API keys.** Your Composio and OpenRouter keys are kept in the iOS Keychain or Android Keystore, readable only by this app on this device. The app shows only their last 4 characters.
- **On the network.** The app talks only to Composio (`backend.composio.dev`), to read your tools, to OpenRouter (`openrouter.ai`), to write the brief and, when you tap listen, read it aloud, and to Hugging Face (`huggingface.co`), only to download a speech model you choose, all over HTTPS. It sends no telemetry.
- **What leaves the phone.** Tool requests go to Composio under your own account. With an OpenRouter key, summaries of what was read, your goals and your recent updates go to OpenRouter, which only uses providers that don't train on or store prompts. Meeting links, passcodes and common token formats are removed first.
- **Your voice.** Dictation runs Whisper on the phone; audio is kept in memory only while you speak and is never saved or sent. The microphone is on only between your taps.
- **Apple Calendar and Reminders.** What OS reads there goes only to the model on the phone. If you turn on Apple sync in the Goals tab, OS writes your deadlines and deliverables there, with the names of the people expecting them, in a calendar and a list of its own. Those apps then store them by your own settings, which usually means iCloud. OS only changes or deletes items that carry its marker.
- **Erasing.** Settings → Your data → "Erase everything on this phone" removes your keys and all saved data, cancels reminders, and removes what OS added to Apple Calendar and Reminders. Deleting the app does the same, except that what it added to Apple's apps stays until you delete it there.
- **Untrusted content.** Email and other tool data is kept apart from the model's instructions, and the model has no tools. Brief text renders without live links.
