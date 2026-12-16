import { Directory, Paths } from 'expo-file-system';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { openDatabaseSync } from 'expo-sqlite';
import { createComposioGateway } from './core/composio';
import { localModel } from './llm';
import { phoneData } from './phone';
import { Store, type Schedule, type Secrets, type Sql } from './core/db';
import { isOldKey, migrateOldCopy } from './core/migrate';
import { createOs, type Os } from './core/os';
import { reminders } from './core/schedule';
import type { GoalReminder } from './core/goals';

const KIND_TITLE: Record<Schedule['kind'], string> = { morning: 'Morning brief', afternoon: 'Afternoon brief', evening: 'Evening brief', night: 'Night brief' };
const OLD_AI_KEY = 'os.offlineOpenRouterKey';
const OLD_CONNECTION = 'os.connection';

function openSql(): Sql {
  const db = openDatabaseSync('os.db');
  return {
    exec: (source) => db.execSync(source),
    run: (source, ...params) => {
      const result = db.runSync(source, params);
      return { changes: result.changes, lastInsertRowId: result.lastInsertRowId };
    },
    get: (source, ...params) => db.getFirstSync<Record<string, unknown>>(source, params),
    all: (source, ...params) => db.getAllSync<Record<string, unknown>>(source, params),
  };
}

/** Never carried to another phone, not even by an encrypted backup. */
const THIS_PHONE: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** API keys stay in the iOS Keychain or Android Keystore, readable only by this app on this device. */
const keychain: Secrets = {
  get: (key) => SecureStore.getItem(`os.secret.${key}`),
  set: (key, value) => SecureStore.setItem(`os.secret.${key}`, value, THIS_PHONE),
  delete: (key) => void SecureStore.deleteItemAsync(`os.secret.${key}`),
};

/**
 * Sets one weekly reminder per schedule and day. Tapping it opens the app, which writes the brief.
 * Asks for permission the first time there's a schedule. Without permission, briefs are still
 * written when you open the app after the time.
 */
export async function setReminders(schedules: Schedule[]): Promise<void> {
  try {
    await cancelWhere((goal) => !goal);
    const wanted = reminders(schedules);
    if (!wanted.length) return;
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && !(await Notifications.requestPermissionsAsync()).granted) return;
    for (const r of wanted) {
      await Notifications.scheduleNotificationAsync({
        content: { title: KIND_TITLE[r.kind], body: 'Open OS to write it.', data: { scheduleId: r.scheduleId } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: r.weekday, hour: r.hour, minute: r.minute },
      });
    }
  } catch {
    // Reminders are a convenience. A failure here never stops the schedule itself.
  }
}

/**
 * Brief reminders and goal reminders are set apart, so setting one never clears the other.
 * Reminders an older version set for weekly goals (marked `woop`) count as goal reminders.
 */
async function cancelWhere(match: (isGoal: boolean) => boolean): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  for (const n of scheduled) {
    if (match(n.content.data?.goals === true || n.content.data?.woop === true)) await Notifications.cancelScheduledNotificationAsync(n.identifier);
  }
}

/** Sets the goal reminders: the evening before a deadline, and mornings while a draft is unsent. One-off dates, set again whenever the app opens. */
export function setGoalReminders(list: GoalReminder[]): Promise<void> {
  // One at a time, so an older list can't be scheduled after a newer one cleared it.
  settingGoals = settingGoals.then(() => scheduleGoals(list));
  return settingGoals;
}
let settingGoals: Promise<void> = Promise.resolve();

async function scheduleGoals(list: GoalReminder[]): Promise<void> {
  try {
    await cancelWhere((goal) => goal);
    if (!list.length) return;
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && !(await Notifications.requestPermissionsAsync()).granted) return;
    for (const r of list) {
      await Notifications.scheduleNotificationAsync({
        identifier: r.id,
        content: { title: r.title, body: r.body, data: { goals: true } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at },
      });
    }
  } catch {
    // Reminders are a convenience. Goals work without them.
  }
}

/** Saves the key again, since one from before keys were locked to this phone could still move to another. */
function lockKey(): void {
  try {
    const key = keychain.get('composio');
    if (key) keychain.set('composio', key);
  } catch {
    // The key still works as it was, and the next start tries again.
  }
}

/** Moves the copy the app kept when it read from your Mac into this phone's store, then removes it. */
async function migrate(store: Store): Promise<void> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter(isOldKey);
    const entries = (await AsyncStorage.multiGet(keys)) as Array<[string, string | null]>;
    migrateOldCopy(store, { entries });
    if (keys.length) await AsyncStorage.multiRemove(keys);
    await SecureStore.deleteItemAsync(OLD_AI_KEY).catch(() => undefined);
    // The old server address and token. Nothing uses them now.
    await SecureStore.deleteItemAsync(OLD_CONNECTION).catch(() => undefined);
  } catch {
    // The old copy is left in place, and the next start tries again.
  }
}

let os: Promise<Os> | null = null;

/** The one OS instance on this phone, created on first use. */
export function openOs(): Promise<Os> {
  os ??= (async () => {
    const store = new Store(openSql(), keychain);
    await migrate(store);
    lockKey();
    // Whisper is gone: its speech models only take up space.
    try { const old = new Directory(Paths.document, 'whisper'); if (old.exists) old.delete(); } catch { /* left for next start */ }
    const instance = createOs({
      store,
      createGateway: (apiKey) => createComposioGateway(apiKey),
      localModel,
      phone: phoneData,
      onSchedulesChanged: (schedules) => void setReminders(schedules),
      onGoalsChanged: (list) => void setGoalReminders(list),
    });
    void setReminders(instance.listSchedules()).then(() => instance.syncGoalReminders());
    return instance;
  })();
  return os;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});
