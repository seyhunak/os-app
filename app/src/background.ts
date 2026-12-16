import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { openOs } from './device';

/**
 * Reads your tools while the app is closed, so the day's first brief starts with them in hand.
 * iOS decides when, usually while the phone is charging, and may not do it at all.
 */
const TASK = 'os.prefetch';
/** The soonest iOS may run it again, in minutes. Tools already read today aren't read again. */
const EVERY_MINUTES = 60;

export const backgroundSupported = Platform.OS === 'ios';

// Defined as the app's code loads, since iOS can start the app just to run it.
TaskManager.defineTask(TASK, async () => {
  try {
    await (await openOs()).prefetch();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Asks iOS to run it, or to stop. */
export async function scheduleBackground(on: boolean): Promise<void> {
  const registered = await TaskManager.isTaskRegisteredAsync(TASK);
  if (on) await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: EVERY_MINUTES });
  else if (registered) await BackgroundTask.unregisterTaskAsync(TASK);
}

/** False when Background App Refresh is off for OS, or the phone can't do it. */
export const backgroundAllowed = async () => (await BackgroundTask.getStatusAsync().catch(() => null)) === BackgroundTask.BackgroundTaskStatus.Available;
