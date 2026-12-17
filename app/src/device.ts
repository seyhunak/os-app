import { Directory, Paths } from 'expo-file-system';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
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
import { showGlance } from './widgets';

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
/** The same, but readable while the phone is locked, once it's been unlocked since it was turned on. */
const THIS_PHONE_LOCKED: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
/** True while tools may be read in the background, which is mostly while the phone is locked. */
let readWhileLocked = false;

/** API keys stay in the iOS Keychain or Android Keystore, readable only by this app on this device. */
const keychain: Secrets = {
  get: (key) => SecureStore.getItem(`os.secret.${key}`),
  set: (key, value) => SecureStore.setItem(`os.secret.${key}`, value, readWhileLocked ? THIS_PHONE_LOCKED : THIS_PHONE),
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

/** The kind of reminder that has a button for marking the goal delivered. */
const DELIVER = 'deliver';

/** The goal whose reminder's "Delivered" button was tapped, or null for any other tap. */
export function deliveredIn(response: Notifications.NotificationResponse): number | null {
  const id = response.notification.request.content.data?.goalId;
  return response.actionIdentifier === DELIVER && typeof id === 'number' ? id : null;
}

async function scheduleGoals(list: GoalReminder[]): Promise<void> {
  try {
    await cancelWhere((goal) => goal);
    if (!list.length) return;
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && !(await Notifications.requestPermissionsAsync()).granted) return;
    // It opens the app: iOS drops a button that doesn't when the app has been closed.
    await Notifications.setNotificationCategoryAsync(DELIVER, [{ identifier: DELIVER, buttonTitle: 'Delivered', options: { opensAppToForeground: true } }]);
    for (const r of list) {
      await Notifications.scheduleNotificationAsync({
        identifier: r.id,
        content: { title: r.title, body: r.body, data: { goals: true, ...(r.delivers === undefined ? null : { goalId: r.delivers }) }, ...(r.delivers === undefined ? null : { categoryIdentifier: DELIVER }) },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at },
      });
    }
  } catch {
    // Reminders are a convenience. Goals work without them.
  }
}

/**
 * Saves the key again, so it's kept as the background setting needs it. One from before keys were
 * locked to this phone could also still move to another until this.
 */
export function lockKey(whileLocked: boolean): void {
  readWhileLocked = whileLocked;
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

/** The model stops when the phone locks, and a brief can take longer than the phone waits to do that. */
function keepScreenOn(on: boolean): void {
  void (on ? activateKeepAwakeAsync('brief') : deactivateKeepAwake('brief')).catch(() => undefined);
}

let os: Promise<Os> | null = null;

/** The one OS instance on this phone, created on first use. */
export function openOs(): Promise<Os> {
  os ??= (async () => {
    const store = new Store(openSql(), keychain);
    await migrate(store);
    lockKey(store.getSetting('background_refresh') === 'on');
    // Whisper is gone: its speech models only take up space.
    try { const old = new Directory(Paths.document, 'whisper'); if (old.exists) old.delete(); } catch { /* left for next start */ }
    const instance = createOs({
      store,
      createGateway: (apiKey) => createComposioGateway(apiKey),
      localModel,
      phone: phoneData,
      onSchedulesChanged: (schedules) => void setReminders(schedules),
      onGoalsChanged: (list) => void setGoalReminders(list),
      onGlanceChanged: showGlance,
      onWriting: keepScreenOn,
    });
    void setReminders(instance.listSchedules()).then(() => instance.syncGoalReminders());
    return instance;
  })();
  return os;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});
