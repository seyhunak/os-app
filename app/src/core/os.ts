import { BriefService, selectedToolkits } from './briefs';
import { TOOLKITS, toolkitBySlug } from './collectors';
import type { ComposioGateway, ConnectedAccount } from './composio';
import type { PhoneAccess, PhoneData } from './phone';
import { createComposer, DEFAULT_ENERGY_PEAK, isEnergyPeak, type EnergyPeak, type AiConfig, type Composer, type LocalModel, type OnProgress } from './compose';
import { LOCAL_MODEL } from './models';
import type { Brief, Kind, Schedule, Store } from './db';
import { redact } from './redact';
import { DEFAULT_PHONON_VOICE, isPhononVoice, type PhononVoice } from './voice';
import { dueSchedule, nextRun } from './schedule';
import { suggestCommitment, WHAT_LIMIT, WHO_LIMIT } from './commit';
import {
  addDays, cleanGoals, GOAL_LIMIT, goalReminders, localDay, MAX_GOALS, MAX_SAVED, savedFromOldGoals, weekStartOf, type Goal, type GoalReminder,
} from './big3';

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
  now?(): Date;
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
  const aiConfig = (): AiConfig | null => {
    const model = deps.localModel?.() ?? null;
    return model ? { model } : null;
  };
  // OpenRouter is gone: forget the key and what it left behind.
  if (store.getSecret('openrouter')) store.deleteSecret('openrouter');
  for (const key of ['ai_last_route', 'speech_voice', 'voice_language', 'whisper_model', 'ai_model_openrouter', 'free_models', 'openrouter_free_models', 'recommended_models']) store.deleteSetting(key);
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
   * Goals from before the Big 3, the OKRs Settings kept, notes pasted at onboarding and wishes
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
  const lastFour = (key: string | null) => (key ? key.slice(-4) : null);

  const briefs = new BriefService({
    store,
    gateway,
    accounts,
    phone: deps.phone,
    warm: () => deps.localModel?.()?.warm?.() ?? null,
    composer: () => {
      const config = aiConfig();
      return config ? (deps.createComposer ? deps.createComposer(config) : createComposer(config)) : null;
    },
    now,
  });

  const voice = (): VoiceSettings => {
    const phonon = store.getSetting('phonon_voice');
    return { phononVoice: isPhononVoice(phonon) ? phonon : DEFAULT_PHONON_VOICE };
  };

  const energyPeak = (): EnergyPeak => {
    const saved = store.getSetting('energy_peak');
    return isEnergyPeak(saved) ? saved : DEFAULT_ENERGY_PEAK;
  };
  const thisWeek = () => weekStartOf(now());
  const goalsChanged = () => deps.onGoalsChanged?.(goalReminders(store.listGoals(thisWeek()), now(), store.hasAnyGoals()));
  /** Last week's goals that weren't done and aren't on this week's list yet. */
  const carryable = (current: Goal[]) => {
    const taken = new Set(current.map((g) => g.text.toLowerCase()));
    return store.listGoals(addDays(thisWeek(), -7)).filter((g) => !g.doneAt && !taken.has(g.text.toLowerCase()));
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
        timezone: store.getSetting('timezone'),
        energyPeak: energyPeak(),
        voice: voice(),
        selectedToolkits: selectedToolkits(store),
        hasBriefs: store.latestBrief() !== null,
        hasSchedules: store.listSchedules().length > 0,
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

    /** Goals saved from before, offered as one-tap picks when you set your Big 3. */
    async savedGoals() {
      return { saved: savedGoals() };
    },
    async removeSavedGoal(index: number) {
      const list = savedGoals();
      if (list[index] === undefined) throw new OsError('Saved goal not found');
      store.setSetting('saved_goals', JSON.stringify(list.filter((_, i) => i !== index)));
      return { saved: savedGoals() };
    },

    async saveEnergyPeak(peak: EnergyPeak) {
      if (!isEnergyPeak(peak)) throw new OsError('Unknown energy peak');
      store.setSetting('energy_peak', peak);
      return { energyPeak: peak };
    },

    async saveVoice(change: Partial<VoiceSettings>) {
      if (change.phononVoice !== undefined) {
        if (!isPhononVoice(change.phononVoice)) throw new OsError('Unknown voice');
        store.setSetting('phonon_voice', change.phononVoice);
      }
      return { voice: voice() };
    },

    async saveTimezone(timezone: string) {
      if (!validTimezone(timezone)) throw new OsError('Unknown timezone');
      store.setSetting('timezone', timezone);
      return { timezone };
    },

    async ledger() {
      return { entries: store.listLedger() };
    },
    async addUpdate(text: string) {
      const value = text.trim();
      if (!value) throw new OsError('Write a short update first');
      if (value.length > 1000) throw new OsError('Keep updates under 1,000 characters');
      return store.addLedgerEntry(redact(value), now().toISOString());
    },

    async briefs() {
      return { briefs: store.listBriefs() };
    },
    async archiveBriefs(ids: number[]) {
      return { archived: store.archiveBriefs(ids, now()) };
    },
    generateBrief(kind: Kind, refresh = false, onProgress?: OnProgress): Promise<Brief> {
      return briefs.generate({ kind, trigger: 'manual', refresh, ...(onProgress ? { onProgress } : {}) });
    },
    /** Writes today's first brief, unless one from today already exists, in which case that one comes back. */
    async generateTodayBrief(kind: Kind): Promise<Brief> {
      return (await briefs.generateIfStale({ kind, trigger: 'manual' })).brief;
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
        return brief;
      } catch (error) {
        store.recordScheduleRun(schedule.id, `failed: ${error instanceof Error ? redact(error.message) : 'unknown error'}`, now());
        throw error;
      }
    },

    /** This week's Big 3, last week's unfinished goals you can carry over, and the weeks before. */
    async goals() {
      const week = thisWeek();
      const current = store.listGoals(week);
      const past = new Map<string, Goal[]>();
      for (const g of store.listPastGoals(week)) past.set(g.weekStart, [...(past.get(g.weekStart) ?? []), g]);
      return {
        weekStart: week,
        today: localDay(now()),
        goals: current,
        carryOver: carryable(current),
        past: [...past].map(([weekStart, goals]) => ({ weekStart, goals })),
      };
    },
    /** Sets this week's Big 3, in order. A goal kept from before stays done if it was. */
    async saveGoals(texts: string[]) {
      const goals = cleanGoals(texts);
      if (!goals.length) throw new OsError('Write at least one goal');
      if (goals.length > MAX_GOALS) throw new OsError(`Keep it to ${MAX_GOALS} goals`);
      if (goals.some((g) => g.length > GOAL_LIMIT)) throw new OsError(`Keep each goal under ${GOAL_LIMIT} characters`);
      const saved = store.setGoals(thisWeek(), goals, now());
      goalsChanged();
      return { goals: saved };
    },
    /** Ticks a goal off, or opens it again. */
    async setGoalDone(id: number, done: boolean) {
      if (!store.setGoalDone(id, done, now())) throw new OsError('Goal not found');
      goalsChanged();
      return store.getGoal(id)!;
    },
    /** Adds last week's unfinished goals to this week, up to three in all. */
    async carryOver() {
      const current = store.listGoals(thisWeek());
      const moving = carryable(current);
      const texts = [...current.map((g) => g.text), ...moving.map((g) => g.text)].slice(0, MAX_GOALS);
      // A commitment still ahead comes along; one whose day has passed stays with last week.
      const today = localDay(now());
      const carried = new Map(moving.filter((g) => g.commitment && g.commitment.by >= today).map((g) => [g.text.toLowerCase(), g.commitment!]));
      const saved = store.setGoals(thisWeek(), texts, now(), carried);
      goalsChanged();
      return { goals: saved };
    },
    /** A commitment that would make this goal necessary, and the message to send, before the user names who. */
    async suggestCommitment(id: number) {
      const goal = store.getGoal(id);
      if (!goal) throw new OsError('Goal not found');
      return suggestCommitment(goal.text, now());
    },
    /**
     * Sets who expects something from a goal, what, and by when. A changed commitment is a new
     * draft until the user says they sent it; an unchanged one keeps being sent.
     */
    async setCommitment(id: number, input: { who: string; what: string; by: string }) {
      const goal = store.getGoal(id);
      if (!goal) throw new OsError('Goal not found');
      const who = input.who.replace(/\s+/g, ' ').trim();
      const what = input.what.replace(/\s+/g, ' ').trim();
      if (!who) throw new OsError('Say who is expecting it');
      if (!what) throw new OsError('Say what they will get');
      if (who.length > WHO_LIMIT) throw new OsError(`Keep who under ${WHO_LIMIT} characters`);
      if (what.length > WHAT_LIMIT) throw new OsError(`Keep what under ${WHAT_LIMIT} characters`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.by)) throw new OsError('Pick a day');
      if (input.by < localDay(now())) throw new OsError('Pick today or a day ahead');
      const before = goal.commitment;
      const same = before && before.who === who && before.what === what && before.by === input.by;
      store.setCommitment(id, { who, what, by: input.by, sentAt: same ? before.sentAt : null });
      goalsChanged();
      return store.getGoal(id)!;
    },
    /** Marks a goal's commitment sent, the moment it became real, or back to a draft. */
    async markCommitmentSent(id: number, sent: boolean) {
      const goal = store.getGoal(id);
      if (!goal?.commitment) throw new OsError('Commitment not found');
      store.setCommitment(id, { ...goal.commitment, sentAt: sent ? now().toISOString() : null });
      goalsChanged();
      return store.getGoal(id)!;
    },
    async clearCommitment(id: number) {
      if (!store.setCommitment(id, null)) throw new OsError('Goal not found');
      goalsChanged();
      return store.getGoal(id)!;
    },
    /** Sets the goal reminders again, such as when the app opens, since they're one-off dates. */
    syncGoalReminders: () => goalsChanged(),

    /** Erases keys, goals, updates, briefs and schedules from this phone, and its reminders. */
    async eraseEverything() {
      store.eraseAll();
      schedulesChanged();
      goalsChanged();
      return { ok: true };
    },

    /** True when a schedule's time has passed today and its brief isn't written yet. */
    hasDueSchedule: () => dueSchedule(store.listSchedules(), now()) !== null,

    /** Every schedule, for setting the phone's reminders when the app starts. */
    listSchedules: () => store.listSchedules(),
  };
}

export type Os = ReturnType<typeof createOs>;
