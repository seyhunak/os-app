import { BriefService, selectedToolkits } from './briefs';
import { TOOLKITS, toolkitBySlug } from './collectors';
import type { ComposioGateway, ConnectedAccount } from './composio';
import type { PhoneAccess, PhoneData, PhoneSource } from './phone';
import { createComposer, type AiConfig, type Composer, type LocalModel, type OnProgress } from './compose';
import { LOCAL_MODEL } from './models';
import type { Brief, Kind, Schedule, Store } from './db';
import { redact } from './redact';
import { DEFAULT_PHONON_VOICE, isPhononVoice, type PhononVoice } from './voice';
import { dueSchedule, nextRun } from './schedule';
import { suggestCommitment, WHAT_LIMIT, WHO_LIMIT } from './commit';
import { goalReminders, isDay, localDay, MAX_DELIVERABLES, MAX_OPEN, MAX_SAVED, savedFromOldGoals, TEXT_LIMIT, type Goal, type GoalReminder } from './goals';
import { addedByOs, planMarker } from './phone';
import { place, planDays, PLANNED, planWindow, type Block, type PlanItem } from './plan';
import { AppleSync } from './sync';

export interface OsDeps {
  store: Store;
  createGateway(apiKey: string): ComposioGateway;
  /** This phone's calendars and reminders, read without Composio. */
  phone?: PhoneData;
  /** The model on this phone, or null until it's downloaded. */
  localModel?(): LocalModel | null;
  createComposer?(config: AiConfig): Composer;
  /** Told whenever schedules change, so the phone can set its reminders again. */
  onSchedulesChanged?(schedules: Schedule[]): void;
  /** Told whenever the goal reminders change, so the phone can set them again. */
  onGoalsChanged?(reminders: GoalReminder[]): void;
  /** Told whenever what a widget or Live Activity shows may have changed. */
  onGlanceChanged?(glance: Glance): void;
  /** Told when a brief starts being written and when it stops, whether or not it worked. */
  onWriting?(writing: boolean): void;
  now?(): Date;
}

/** What the phone shows outside the app: the newest brief, and the open goals, soonest deadline first. */
export interface Glance {
  brief: Brief | null;
  goals: Goal[];
  /** The goal whose deadline is on the Lock Screen, or null. */
  live: Goal | null;
  /** That same goal once it's delivered, so the Lock Screen can say so before it goes. */
  delivered: Goal | null;
}

/** Who reads a brief aloud. Saved on this phone. */
export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  phononVoice: DEFAULT_PHONON_VOICE,
};

export interface VoiceSettings {
  /** Which Phonon voice reads. */
  phononVoice: PhononVoice;
}

export type ScheduleInput = Pick<Schedule, 'kind' | 'time' | 'days' | 'timezone' | 'enabled'>;

/** A problem to show as is. Everything else is reported with a general message. */
export class OsError extends Error {}

/** Background reads start at this hour, so the day's one read isn't spent in the middle of the night. */
const PREFETCH_FROM_HOUR = 5;
/** The longest update the ledger takes. */
export const UPDATE_LIMIT = 1000;
const ACCOUNTS_TTL_MS = 86_400_000;
const KINDS: Kind[] = ['morning', 'afternoon', 'evening', 'night'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const validTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

function checkSchedule(input: ScheduleInput): ScheduleInput {
  if (!KINDS.includes(input.kind)) throw new OsError('Choose morning, afternoon, evening or night');
  if (!TIME.test(input.time)) throw new OsError('Use HH:MM');
  const days = [...new Set(input.days)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  if (!days.length) throw new OsError('Choose at least one day');
  if (!validTimezone(input.timezone)) throw new OsError('Unknown timezone');
  return { ...input, days, enabled: input.enabled !== false };
}

const checkKey = (apiKey: string) => {
  const key = apiKey.trim();
  if (key.length < 8 || key.length > 512) throw new OsError("That doesn't look like an API key.");
  return key;
};

/**
 * Everything the old server did, run on this phone: keys in the Keychain, data in SQLite, and
 * your tools read through Composio, the only service it talks to. The AI runs on this phone.
 */
export function createOs(deps: OsDeps) {
  const { store } = deps;
  const now = () => deps.now?.() ?? new Date();
  const composioKey = () => store.getSecret('composio');
  /** On unless it was turned off. */
  const thinking = () => store.getSetting('model_thinking') !== 'off';
  const aiConfig = (): AiConfig | null => {
    const model = deps.localModel?.() ?? null;
    return model ? { model, thinking: thinking() } : null;
  };
  // OpenRouter and the energy setting are gone: forget the key and what they left behind.
  if (store.getSecret('openrouter')) store.deleteSecret('openrouter');
  for (const key of ['energy_peak', 'ai_last_route', 'speech_voice', 'voice_language', 'whisper_model', 'ai_model_openrouter', 'free_models', 'openrouter_free_models', 'recommended_models']) store.deleteSetting(key);
  const gateway = () => {
    const key = composioKey();
    return key ? deps.createGateway(key) : null;
  };
  /** The account list changes rarely, so it's reused for a day. Connecting a tool or "Check connections" asks again. */
  const accounts = async (g: ComposioGateway, fresh = false): Promise<ConnectedAccount[]> => {
    const at = now().getTime();
    const cached = store.getSetting('accounts_cache');
    if (cached && !fresh) {
      const saved = JSON.parse(cached) as { at: number; list: ConnectedAccount[] };
      if (at - saved.at < ACCOUNTS_TTL_MS) return saved.list;
    }
    const list = await g.listActiveAccounts();
    store.setSetting('accounts_cache', JSON.stringify({ at, list }));
    return list;
  };
  const forgetAccounts = () => store.deleteSetting('accounts_cache');
  const savedGoals = (): string[] => JSON.parse(store.getSetting('saved_goals') ?? '[]') as string[];
  /**
   * Goals from before the Goals tab, the OKRs Settings kept, notes pasted at onboarding and wishes
   * saved for WOOP, become saved goals once, offered as one-tap picks.
   */
  const moveOldGoals = () => {
    const list = store.getSetting('goals_list');
    const legacy = store.getSetting('goals');
    const wishes = store.getSetting('woop_wishes');
    if (list === null && legacy === null && wishes === null) return;
    const old = list ? (JSON.parse(list) as string[]) : legacy?.trim() ? [legacy] : [];
    const fromWoop = wishes ? (JSON.parse(wishes) as string[]) : [];
    const merged = [...new Map([...savedGoals(), ...fromWoop, ...savedFromOldGoals(old)].map((w) => [w.toLowerCase(), w])).values()].slice(0, MAX_SAVED);
    store.transaction(() => {
      store.setSetting('saved_goals', JSON.stringify(merged));
      store.deleteSetting('goals_list');
      store.deleteSetting('goals');
      store.deleteSetting('woop_wishes');
    });
  };
  moveOldGoals();
  store.moveWeeklyGoals(now());
  const lastFour = (key: string | null) => (key ? key.slice(-4) : null);

  const briefs = new BriefService({
    store,
    gateway,
    accounts,
    phone: deps.phone,
    syncGoals: () => apple.run(),
    warm: () => deps.localModel?.()?.warm?.() ?? null,
    composer: () => {
      const config = aiConfig();
      return config ? (deps.createComposer ? deps.createComposer(config) : createComposer(config)) : null;
    },
    ...(deps.onWriting ? { onWriting: deps.onWriting } : {}),
    now,
  });

  const voice = (): VoiceSettings => {
    const phonon = store.getSetting('phonon_voice');
    return { phononVoice: isPhononVoice(phonon) ? phonon : DEFAULT_PHONON_VOICE };
  };

  /** The goal last put on the Lock Screen. `liveGoal` is that one while it's still open. */
  const chosenGoal = (): Goal | null => {
    const id = Number(store.getSetting('live_goal') ?? 0);
    const goal = id ? store.getGoal(id) : null;
    return goal?.commitment ? goal : null;
  };
  const liveGoal = (): Goal | null => {
    const goal = chosenGoal();
    return goal && !goal.deliveredAt && !goal.shelved ? goal : null;
  };
  const deliveredGoal = (): Goal | null => {
    const goal = chosenGoal();
    return goal?.deliveredAt ? goal : null;
  };
  const glanceChanged = () => deps.onGlanceChanged?.({ brief: store.latestBrief(), goals: store.openGoals(), live: liveGoal(), delivered: deliveredGoal() });
  const remindersChanged = () => {
    deps.onGoalsChanged?.(goalReminders(store.openGoals(), now()));
    glanceChanged();
  };
  /** A brief, once the widgets know about it. */
  const shown = (brief: Brief): Brief => {
    glanceChanged();
    return brief;
  };
  const apple = new AppleSync({ store, phone: deps.phone, now, onChanged: remindersChanged });
  /** Sets the phone's reminders again, and takes the change to Apple's apps in the background. */
  const goalsChanged = () => {
    remindersChanged();
    void apple.run();
  };
  const PHONE_SOURCES: PhoneSource[] = ['calendar', 'reminders'];
  const appleState = async () => {
    const { phone } = deps;
    const supported = Boolean(phone?.sync && PHONE_SOURCES.every((s) => phone.supports(s)));
    const access = async (s: PhoneSource): Promise<PhoneAccess> => (supported ? phone!.access(s).catch((): PhoneAccess => 'undetermined') : 'denied');
    return {
      /** iPhone only. */
      supported,
      on: apple.on,
      access: { calendar: await access('calendar'), reminders: await access('reminders') },
      problems: apple.problems(),
    };
  };
  const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
  const goalOr = (id: number): Goal => {
    const goal = store.getGoal(id);
    if (!goal) throw new OsError('Goal not found');
    return goal;
  };
  const deliverableOr = (id: number) => {
    const d = store.getDeliverable(id);
    if (!d) throw new OsError('Deliverable not found');
    return d;
  };
  const needRoom = () => {
    if (store.openGoals().length >= MAX_OPEN) throw new OsError(`Keep it to ${MAX_OPEN} open goals. Deliver or delete one first.`);
  };
  const checkDeliverable = (goal: Goal, text: string, due: string | null | undefined) => {
    const value = tidy(text);
    if (!value) throw new OsError('Write what you must deliver');
    if (value.length > TEXT_LIMIT) throw new OsError(`Keep it under ${TEXT_LIMIT} characters`);
    if (due && !isDay(due)) throw new OsError('Pick a day');
    // On the deadline is the same as having no day of its own, so it follows when the deadline moves.
    return { text: value, due: due && due !== goal.commitment?.by ? due : null };
  };
  /** The goal as it stands after a change, once the phone has been told. */
  const changed = (id: number): Goal => {
    goalsChanged();
    return goalOr(id);
  };

  const schedulesChanged = () => deps.onSchedulesChanged?.(store.listSchedules());
  const withNextRun = (s: Schedule) => ({ ...s, nextRun: nextRun(s, now())?.toISOString() ?? null });

  return {
    async status() {
      return {
        composio: composioKey() ? ('saved' as const) : null,
        composioHint: lastFour(composioKey()),
        /** The model on this phone, and whether it's downloaded. */
        model: { id: LOCAL_MODEL.id, name: LOCAL_MODEL.name, bytes: LOCAL_MODEL.bytes, installed: aiConfig() !== null },
        /** Whether the model thinks before it writes a brief. */
        thinking: thinking(),
        timezone: store.getSetting('timezone'),
        voice: voice(),
        selectedToolkits: selectedToolkits(store),
        hasBriefs: store.latestBrief() !== null,
        hasSchedules: store.listSchedules().length > 0,
        backgroundRefresh: store.getSetting('background_refresh') === 'on',
      };
    },

    async saveComposioKey(apiKey: string) {
      const key = checkKey(apiKey);
      try {
        await deps.createGateway(key).verify();
      } catch {
        throw new OsError("Composio didn't accept that key, or couldn't be reached. Check the key and try again.");
      }
      store.setSecret('composio', key);
      forgetAccounts();
      return { composio: 'saved' as const };
    },

    async removeCredential(name: 'composio') {
      store.deleteSecret(name);
      forgetAccounts();
      return { ok: true };
    },

    async toolkits(fresh = false) {
      const g = gateway();
      let connected: ConnectedAccount[] = [];
      let error: string | null = null;
      let needsAuth = false;
      if (g) {
        try {
          connected = await accounts(g, fresh);
        } catch (failure) {
          needsAuth = /\b40[13]\b|unauthori[sz]ed|forbidden|invalid.*key/i.test(failure instanceof Error ? failure.message : String(failure));
          error = needsAuth ? "Composio didn't accept your API key. Open Composio to get a new one." : "Couldn't reach Composio to check your connections";
        }
      }
      const selected = selectedToolkits(store);
      const { phone } = deps;
      // A tool the phone doesn't have, such as Reminders on Android, isn't offered.
      const offered = TOOLKITS.filter((t) => !t.phone || phone?.supports(t.phone));
      const access = new Map<string, PhoneAccess>(await Promise.all(offered.flatMap((t) => (t.phone && phone
        ? [phone.access(t.phone).catch((): PhoneAccess => 'undetermined').then((a) => [t.slug, a] as const)]
        : []))));
      return {
        error,
        needsAuth,
        toolkits: offered.map((t) => ({
          slug: t.slug,
          name: t.name,
          category: t.category,
          description: t.description,
          noAuth: Boolean(!t.phone && t.noAuth),
          /** Read on this phone after it allows access, rather than through Composio. */
          onPhone: Boolean(t.phone),
          ...(t.phone ? { access: access.get(t.slug) ?? 'undetermined' } : {}),
          selected: selected.includes(t.slug),
          accounts: t.phone ? Number(access.get(t.slug) === 'granted') : t.noAuth ? 1 : connected.filter((a) => a.toolkit === t.slug).length,
        })),
      };
    },

    async selectToolkits(slugs: string[]) {
      const known = [...new Set(slugs)].filter((s) => toolkitBySlug(s));
      store.setSetting('selected_toolkits', JSON.stringify(known));
      return { selectedToolkits: known };
    },

    /** Starts Composio's sign-in, or for a tool on the phone, asks the phone for access. */
    async connectToolkit(slug: string): Promise<{ redirectUrl: string | null; access?: PhoneAccess }> {
      const toolkit = toolkitBySlug(slug);
      if (!toolkit) throw new OsError('Unknown tool');
      if (toolkit.phone) {
        if (!deps.phone?.supports(toolkit.phone)) throw new OsError(`${toolkit.name} isn't available on this phone`);
        return { redirectUrl: null, access: await deps.phone.requestAccess(toolkit.phone) };
      }
      if (toolkit.noAuth) return { redirectUrl: null };
      const g = gateway();
      if (!g) throw new OsError('Connect Composio first');
      forgetAccounts();
      try {
        return await g.authorize(toolkit.slug);
      } catch {
        throw new OsError(`Composio couldn't start the ${toolkit.name} connection. You can also connect it at composio.dev.`);
      }
    },

    /** Goals saved from before, offered as one-tap picks for who you want to become. */
    async savedGoals() {
      return { saved: savedGoals() };
    },
    /** Keeps a goal for later, as a one-tap pick, without opening it. */
    async addSavedGoal(text: string) {
      const value = tidy(text);
      if (!value) throw new OsError('Write the goal first');
      if (value.length > TEXT_LIMIT) throw new OsError(`Keep it under ${TEXT_LIMIT} characters`);
      const list = savedGoals();
      if (list.some((w) => w.toLowerCase() === value.toLowerCase())) return { saved: list };
      if (list.length >= MAX_SAVED) throw new OsError(`Keep it to ${MAX_SAVED} saved goals. Remove one first.`);
      store.setSetting('saved_goals', JSON.stringify([...list, value]));
      return { saved: savedGoals() };
    },
    async removeSavedGoal(index: number) {
      const list = savedGoals();
      if (list[index] === undefined) throw new OsError('Saved goal not found');
      store.setSetting('saved_goals', JSON.stringify(list.filter((_, i) => i !== index)));
      return { saved: savedGoals() };
    },

    async saveVoice(change: Partial<VoiceSettings>) {
      if (change.phononVoice !== undefined) {
        if (!isPhononVoice(change.phononVoice)) throw new OsError('Unknown voice');
        store.setSetting('phonon_voice', change.phononVoice);
      }
      return { voice: voice() };
    },

    /** Takes effect from the next brief. */
    async setThinking(on: boolean) {
      store.setSetting('model_thinking', on ? 'on' : 'off');
      return { thinking: on };
    },

    async saveTimezone(timezone: string) {
      if (!validTimezone(timezone)) throw new OsError('Unknown timezone');
      store.setSetting('timezone', timezone);
      return { timezone };
    },

    async ledger() {
      return { entries: store.listLedger() };
    },
    /** `at` is when it was said, for one that reached OS later, such as through Siri. */
    async addUpdate(text: string, at?: string) {
      const value = text.trim();
      if (!value) throw new OsError('Write a short update first');
      if (value.length > UPDATE_LIMIT) throw new OsError('Keep updates under 1,000 characters');
      return store.addLedgerEntry(redact(value), at ?? now().toISOString());
    },

    async briefs() {
      return { briefs: store.listBriefs() };
    },
    async archiveBriefs(ids: number[]) {
      const archived = store.archiveBriefs(ids, now());
      glanceChanged();
      return { archived };
    },
    generateBrief(kind: Kind, refresh = false, onProgress?: OnProgress): Promise<Brief> {
      return briefs.generate({ kind, trigger: 'manual', refresh, ...(onProgress ? { onProgress } : {}) }).then(shown);
    },
    /** Writes today's first brief, unless one from today already exists, in which case that one comes back. */
    async generateTodayBrief(kind: Kind): Promise<Brief> {
      return shown((await briefs.generateIfStale({ kind, trigger: 'manual' })).brief);
    },
    async setBackgroundRefresh(on: boolean) {
      store.setSetting('background_refresh', on ? 'on' : 'off');
      return { backgroundRefresh: on };
    },
    /**
     * Reads the tools while the app is closed, so the day's first brief has them. Nothing is written.
     * Returns how many tools are ready, or null when it isn't time, or it's turned off.
     */
    async prefetch(): Promise<number | null> {
      if (store.getSetting('background_refresh') !== 'on' || now().getHours() < PREFETCH_FROM_HOUR) return null;
      return briefs.prefetch();
    },

    async schedules() {
      return { schedules: store.listSchedules().map(withNextRun) };
    },
    async createSchedule(input: ScheduleInput) {
      const schedule = store.addSchedule(checkSchedule(input));
      schedulesChanged();
      return withNextRun(schedule);
    },
    async updateSchedule(id: number, input: ScheduleInput) {
      const schedule = store.updateSchedule(id, checkSchedule(input));
      if (!schedule) throw new OsError('Schedule not found');
      schedulesChanged();
      return withNextRun(schedule);
    },
    async deleteSchedule(id: number) {
      if (!store.deleteSchedule(id)) throw new OsError('Schedule not found');
      schedulesChanged();
      return { ok: true };
    },

    /**
     * Writes the brief for a schedule whose time has passed today, if it hasn't been written yet.
     * Called when the app opens or a reminder is tapped. Returns the brief, or null if none was due.
     */
    async runDueSchedule(): Promise<Brief | null> {
      const schedule = dueSchedule(store.listSchedules(), now());
      if (!schedule) return null;
      // Marked first, so opening the app twice while it's writing can't start a second one.
      store.recordScheduleRun(schedule.id, 'running', now());
      try {
        const brief = await briefs.generate({ kind: schedule.kind, trigger: 'schedule' });
        store.recordScheduleRun(schedule.id, `ok: brief ${brief.id}`, now());
        return shown(brief);
      } catch (error) {
        store.recordScheduleRun(schedule.id, `failed: ${error instanceof Error ? redact(error.message) : 'unknown error'}`, now());
        throw error;
      }
    },

    async goals() {
      const open = store.openGoals();
      return { today: localDay(now()), open, delivered: store.deliveredGoals(), earlier: store.earlierGoals(), canAdd: open.length < MAX_OPEN, live: liveGoal()?.id ?? null };
    },
    /**
     * Saves a goal with the circumstance that makes it necessary. A changed promise is a new draft
     * until the user says they sent it; an unchanged one keeps being sent.
     */
    async saveGoal(input: { id?: number; text: string; who: string; what: string; by: string }) {
      const before = input.id === undefined ? null : goalOr(input.id);
      const text = tidy(input.text);
      const who = tidy(input.who);
      const what = tidy(input.what);
      if (!text) throw new OsError('Say who you want to become');
      if (!who) throw new OsError('Say who is expecting it');
      if (!what) throw new OsError('Say what they will get');
      if (text.length > TEXT_LIMIT) throw new OsError(`Keep who you want to become under ${TEXT_LIMIT} characters`);
      if (who.length > WHO_LIMIT) throw new OsError(`Keep who under ${WHO_LIMIT} characters`);
      if (what.length > WHAT_LIMIT) throw new OsError(`Keep what under ${WHAT_LIMIT} characters`);
      if (!isDay(input.by)) throw new OsError('Pick a day');
      const c = before?.commitment;
      if (input.by !== c?.by && input.by < localDay(now())) throw new OsError('Pick today or a day ahead');
      const same = c && c.who === who && c.what === what && c.by === input.by;
      const commitment = { who, what, by: input.by, sentAt: same ? c.sentAt : null };
      if (!before) {
        needRoom();
        return changed(store.addGoal({ text, commitment }, now()).id);
      }
      store.updateGoal(before.id, { text, commitment, movedInCalendar: Boolean(same && before.movedInCalendar) });
      return changed(before.id);
    },
    async deleteGoal(id: number) {
      goalOr(id);
      store.deleteGoal(id);
      goalsChanged();
      return { ok: true };
    },
    /** Finishes a goal once the person has what was promised, or opens it again. */
    async setDelivered(id: number, delivered: boolean) {
      const goal = goalOr(id);
      if (!delivered && goal.deliveredAt) needRoom();
      store.setDelivered(id, delivered ? goal.deliveredAt ?? now().toISOString() : null);
      return changed(id);
    },
    /** Opens an unfinished goal from weeks ago. */
    async pickUpGoal(id: number) {
      if (!goalOr(id).shelved) return goalOr(id);
      needRoom();
      store.setDelivered(id, null);
      return changed(id);
    },
    async addDeliverable(goalId: number, text: string, due?: string | null) {
      const goal = goalOr(goalId);
      const d = checkDeliverable(goal, text, due);
      if (goal.deliverables.filter((x) => !x.hidden).length >= MAX_DELIVERABLES) throw new OsError(`Keep it to ${MAX_DELIVERABLES} deliverables`);
      store.addDeliverable(goalId, d.text, d.due);
      return changed(goalId);
    },
    async updateDeliverable(id: number, input: { text: string; due: string | null }) {
      const { goalId } = deliverableOr(id);
      store.updateDeliverable(id, checkDeliverable(goalOr(goalId), input.text, input.due));
      return changed(goalId);
    },
    async setDeliverableDone(id: number, done: boolean) {
      const { goalId } = deliverableOr(id);
      store.updateDeliverable(id, { doneAt: done ? now().toISOString() : null });
      return changed(goalId);
    },
    async removeDeliverable(id: number) {
      const { goalId } = deliverableOr(id);
      store.deleteDeliverable(id);
      return changed(goalId);
    },
    /** Brings back a deliverable whose reminder was removed in Apple Reminders, with a new reminder. */
    async restoreDeliverable(id: number) {
      const { goalId } = deliverableOr(id);
      store.updateDeliverable(id, { hidden: false });
      store.saveLink('reminders', id, { appleId: null, base: null });
      return changed(goalId);
    },
    /** Adds a deadline to Apple Calendar again after its event was removed there. */
    async putBackEvent(goalId: number) {
      goalOr(goalId);
      store.setEventRemoved(goalId, false);
      store.saveLink('calendar', goalId, { appleId: null, base: null });
      return changed(goalId);
    },
    /** Adds a goal to Apple Reminders again after its reminder was removed there. */
    async putBackReminder(goalId: number) {
      goalOr(goalId);
      store.setReminderRemoved(goalId, false);
      store.saveLink('goals', goalId, { appleId: null, base: null });
      return changed(goalId);
    },
    /** A promise that would make this goal necessary, and a day, before the user names who. */
    async suggestCommitment(text: string) {
      return suggestCommitment(text, now());
    },
    /** Marks a promise sent, the moment it became real, or back to a draft. */
    async markCommitmentSent(id: number, sent: boolean) {
      const goal = goalOr(id);
      if (!goal.commitment) throw new OsError('Commitment not found');
      store.updateGoal(id, { ...goal, commitment: { ...goal.commitment, sentAt: sent ? now().toISOString() : null }, movedInCalendar: false });
      return changed(id);
    },
    /** Remembers which goal's deadline is on the Lock Screen, so a change to it shows there. */
    async setLiveGoal(id: number | null) {
      if (id === null) store.deleteSetting('live_goal');
      else if (!goalOr(id).commitment) throw new OsError('Say who is expecting it first');
      else store.setSetting('live_goal', String(id));
      glanceChanged();
      return { live: liveGoal()?.id ?? null };
    },
    /** Whether goals are kept in Apple Calendar and Reminders, and what's in the way. */
    appleSync: () => appleState(),
    /**
     * Turns it on, asking the phone for access, or off. Turning it off leaves what OS added, unless
     * `remove` asks for it to go.
     */
    async setAppleSync(on: boolean, remove = false) {
      if (on) {
        const { phone } = deps;
        if (!phone?.sync) throw new OsError("Apple Calendar and Reminders aren't available on this phone");
        const access: PhoneAccess[] = [];
        // One at a time: iOS shows one question at once.
        for (const source of PHONE_SOURCES) access.push(await phone.requestAccess(source).catch((): PhoneAccess => 'denied'));
        if (access.includes('granted')) {
          apple.turn(true);
          await apple.run();
        }
        return appleState();
      }
      apple.turn(false);
      if (remove && !await apple.removeAll()) apple.report(["Couldn't remove everything OS added. Delete the OS calendar and list in Apple's apps."]);
      return appleState();
    },
    /** Whether this phone has a calendar OS can put planned time in. */
    canPlan: Boolean(deps.phone?.sync && deps.phone.supports('calendar')),
    /**
     * Puts a brief's first signals in free time in Apple Calendar: today, or tomorrow once today has
     * no room. Asks the phone for access. Planning a day again replaces what's still ahead in it.
     */
    async planDay(kind: Kind, items: PlanItem[]): Promise<{ day: string; blocks: Block[]; left: number }> {
      const { phone } = deps;
      if (!phone?.sync || !phone.supports('calendar')) throw new OsError("Apple Calendar isn't available on this phone");
      const wanted = items.slice(0, PLANNED);
      if (!wanted.length) throw new OsError('There are no signals to plan');
      if ((await phone.requestAccess('calendar')) !== 'granted') throw new OsError("OS isn't allowed to use Calendar. Turn it on for OS in the iPhone's Settings.");
      const at = now();
      for (const day of planDays(kind, at)) {
        const window = planWindow(day, at);
        if (!window) continue;
        const events = await phone.events(window.from, window.to);
        // Planned time that hasn't started is about to be replaced. Deadlines last all day, so they don't count either.
        const busy = events.filter((e) => !e.allDay && !(addedByOs(e) && e.url === planMarker(day) && Date.parse(e.start) >= at.getTime()));
        const blocks = place(wanted, busy, window.from, window.to);
        if (!blocks.length) continue;
        if (!await apple.plan(day, blocks)) throw new OsError('Calendar needs iCloud turned on, or a calendar on this phone, to hold your plan.');
        return { day, blocks, left: wanted.length - blocks.length };
      }
      throw new OsError('There is no free time left to plan');
    },
    /** Brings goals and Apple's apps together now. Never fails; `appleSync` says what went wrong. */
    syncApple: () => apple.run(),

    /** Sets the goal reminders again, such as when the app opens, since they're one-off dates. */
    syncGoalReminders: () => remindersChanged(),

    /** Erases keys, goals, updates, briefs and schedules from this phone, its reminders, and what OS added to Apple's apps. */
    async eraseEverything() {
      // Off first, so no sync puts back what's being removed.
      apple.turn(false);
      const removed = await apple.removeAll(true);
      store.eraseAll();
      schedulesChanged();
      goalsChanged();
      return { ok: true, leftInApple: !removed };
    },

    /** True when a schedule's time has passed today and its brief isn't written yet. */
    hasDueSchedule: () => dueSchedule(store.listSchedules(), now()) !== null,

    /** Every schedule, for setting the phone's reminders when the app starts. */
    listSchedules: () => store.listSchedules(),
  };
}

export type Os = ReturnType<typeof createOs>;
