import { LOCAL_MODEL } from './models';
import { briefDay, toolkitBySlug } from './collectors';
import { goalsForBrief } from './goals';
import { RateLimitError, type ComposioGateway, type ConnectedAccount } from './composio';
import type { PhoneData } from './phone';
import { compactNote, describeComposeError, extractNote, extractSourceSummaries, renderSources, SOURCES_MARKER, STATUS_LABEL, type Composer, type OnProgress } from './compose';
import { neverPulls, type Brief, type Kind, type SourceReport, type Store } from './db';
import { redact, redactDeep } from './redact';
import { UPDATE_CHARS, UPDATES_SENT } from './ledger';

/** Why no brief can be written yet. Every brief is ranked by the model on this phone. */
export const NO_MODEL_MESSAGE = `Download ${LOCAL_MODEL.name} in Settings, under Model, to write a brief. Every brief is ranked by it, on this phone.`;

export interface BriefDeps {
  store: Store;
  gateway(): ComposioGateway | null;
  accounts(gateway: ComposioGateway, fresh: boolean): Promise<ConnectedAccount[]>;
  composer(): Composer | null;
  /** This phone's calendars and reminders, or nothing where the phone can't give them. */
  phone?: PhoneData;
  /** Brings goals up to date with Apple's apps. A brief goes on without it when it fails or is slow. */
  syncGoals?(): Promise<void>;
  syncTimeoutMs?: number;
  /** Starts loading the model, or returns null when there's none to load. */
  warm?(): Promise<void> | null;
  /** Told when a brief starts being written and when it stops, so the phone can keep its screen on. */
  onWriting?(writing: boolean): void;
  now?(): Date;
}

export interface GenerateOptions {
  kind: Kind;
  trigger: Brief['trigger'];
  timezone?: string;
  refresh?: boolean;
  /** Told each step as it happens, in plain words, for the progress view. */
  onProgress?: OnProgress;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function localDate(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** How far back and how many of the user's updates each brief reads. */
const FIRST_UPDATES_MS = 86_400_000;
/** How long to wait before calling a failing tool again. Refetch skips the wait. */
const FAILURE_RETRY_MS = 3_600_000;
/** The longest a brief waits for Apple Calendar and Reminders to bring goals up to date. */
const SYNC_TIMEOUT_MS = 10_000;

type ProgressStateOf = Parameters<OnProgress>[0]['state'];

export const selectedToolkits = (store: Store): string[] => JSON.parse(store.getSetting('selected_toolkits') ?? '[]');

export class BriefService {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: BriefDeps) {}

  /** Runs one at a time, so a schedule firing during a manual run can't spend the pull budget twice. */
  generate(options: GenerateOptions): Promise<Brief> {
    const run = this.queue.then(() => this.run(options));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Writes a brief only if none exists yet for today in the user's timezone; otherwise returns today's.
   * It waits in the same queue, so two apps opening at once get one brief and one set of pulls.
   */
  generateIfStale(options: GenerateOptions): Promise<{ brief: Brief; created: boolean }> {
    const run = this.queue.then(async () => {
      const today = this.todaysBrief(options.timezone);
      return today ? { brief: today, created: false } : { brief: await this.run(options), created: true };
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Reads the tools ahead of the day's first brief and keeps what they say, without writing one.
   * A tool already read today isn't read again. What fails isn't kept, so the brief tries it itself.
   * Returns how many tools have a copy from today.
   */
  prefetch(): Promise<number> {
    const run = this.queue.then(async () => {
      const { store } = this.deps;
      const now = this.deps.now?.() ?? new Date();
      const zone = store.getSetting('timezone') ?? 'UTC';
      // What's on the phone is read fresh by every brief, so there's nothing to keep.
      const slugs = selectedToolkits(store).filter((slug) => !toolkitBySlug(slug)?.phone);
      const { sources } = await this.gather('morning', localDate(now, zone), now, zone, false, () => undefined, { slugs, keepFailures: false });
      return sources.filter((s) => s.status === 'live' || s.status === 'cache').length;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private todaysBrief(timezone?: string): Brief | null {
    const { store } = this.deps;
    // A phone's offline draft never read your tools, so it doesn't count as today's brief.
    const latest = store.listBriefs(30).find((b) => b.trigger !== 'offline');
    if (!latest) return null;
    const zone = timezone ?? store.getSetting('timezone') ?? 'UTC';
    const now = this.deps.now?.() ?? new Date();
    return localDate(new Date(latest.createdAt), zone) === localDate(now, zone) ? latest : null;
  }

  private async syncGoals(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<void>((resolve) => { timer = setTimeout(resolve, this.deps.syncTimeoutMs ?? SYNC_TIMEOUT_MS); });
    try {
      await Promise.race([this.deps.syncGoals?.(), slow]);
    } catch {
      // The goals as they were are still right to rank against.
    } finally {
      clearTimeout(timer);
    }
  }

  private async run(options: GenerateOptions): Promise<Brief> {
    this.writing(true);
    try {
      return await this.write(options);
    } finally {
      this.writing(false);
    }
  }

  private writing(on: boolean): void {
    try {
      this.deps.onWriting?.(on);
    } catch {
      // A screen that may turn off never stops a brief.
    }
  }

  private async write({ kind, trigger, timezone, refresh, onProgress }: GenerateOptions): Promise<Brief> {
    const { store } = this.deps;
    const progress: OnProgress = (step) => {
      try {
        onProgress?.(step);
      } catch {
        // The progress view is a nicety; it never stops a brief.
      }
    };
    const now = this.deps.now?.() ?? new Date();
    const zone = timezone ?? store.getSetting('timezone') ?? 'UTC';
    const date = localDate(now, zone);
    store.pruneCache(now);

    // The model takes a while to load, so it loads while the tools are read rather than after.
    let warming: Promise<void> | null = null;
    try {
      warming = this.deps.warm?.() ?? null;
    } catch {
      warming = null;
    }
    if (warming) {
      progress({ key: 'model:load', text: `Loading ${LOCAL_MODEL.name} on this phone, while your tools are read`, state: 'running' });
      warming.then(
        () => progress({ key: 'model:load', text: `${LOCAL_MODEL.name} is loaded`, state: 'done' }),
        // Writing the brief loads it again and says why if it still can't.
        () => progress({ key: 'model:load', text: `${LOCAL_MODEL.name} didn't load yet, trying again when it's needed`, state: 'skip' }),
      );
    }

    progress({ key: 'goals', text: 'Reading your goals and recent updates', state: 'running' });
    await this.syncGoals();
    const open = store.openGoals();
    const goals = goalsForBrief(open, now);
    // A digest never read the updates, so the window starts at the last brief an AI wrote.
    const lastRanked = store.listBriefs(30).find((b) => b.generator === 'ai');
    const updates = store.listLedger(UPDATES_SENT, lastRanked?.createdAt ?? new Date(now.getTime() - FIRST_UPDATES_MS).toISOString()).reverse();
    progress({
      key: 'goals',
      text: goals ? `Read ${plural(open.length, 'goal')} and ${plural(updates.length, 'update')} ${lastRanked ? 'logged since your last brief' : 'from the last day'}` : 'No goals yet, so nothing can be ranked against them. Add one in the Goals tab',
      state: goals ? 'done' : 'warn',
    });
    const previousNote = compactNote(extractNote(store.latestBrief()?.markdown));
    if (previousNote) progress({ key: 'note', text: 'Picking up the note your last brief left', state: 'done' });

    const { facts, sources } = await this.gather(kind, date, now, zone, Boolean(refresh), progress);
    for (const source of sources) {
      source.label = STATUS_LABEL[source.status];
      const items = (facts[source.toolkit] ?? []) as Array<Record<string, unknown>>;
      const read = source.status === 'live' || source.status === 'cache';
      source.summary = items.length ? toolkitBySlug(source.toolkit)!.summarize(items, zone) : read ? 'Nothing to report.' : '';
    }
    const input = {
      kind,
      date,
      time: new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now),
      weekday: new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'long' }).format(now),
      timezone: zone,
      goals,
      previousNote,
      updates: updates.map((entry) => ({
        at: new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(entry.createdAt)),
        text: entry.text.length > UPDATE_CHARS ? `${entry.text.slice(0, UPDATE_CHARS)}…` : entry.text,
      })),
      facts,
      sources,
    };

    // Every brief is ranked by an AI model. When none can write it, no brief is written and the
    // error says why, rather than a digest that leaves out the judgment a brief is for.
    const read = sources.reduce((n, s) => n + (facts[s.toolkit]?.length ?? 0), 0);
    const cannotRank = (error: unknown): never => {
      const why = describeComposeError(error);
      progress({ key: 'rank', text: `Couldn't rank: ${why}. No brief was written`, state: 'warn' });
      throw new Error(`No brief was written: ${why}.`);
    };
    let composer: Composer | null;
    try {
      composer = this.deps.composer();
    } catch (error) {
      return cannotRank(error);
    }
    if (!composer) {
      progress({ key: 'rank', text: `${LOCAL_MODEL.name} isn't downloaded yet, so the brief could not be ranked`, state: 'warn' });
      throw new Error(NO_MODEL_MESSAGE);
    }
    progress({ key: 'weigh', text: `Handing ${plural(read, 'item')} and your goals to the AI, with secrets already stripped out`, state: 'done' });
    let body: string;
    try {
      body = await composer(input, progress);
      if (!body?.trim()) throw new Error('the AI model returned an empty brief');
    } catch (error) {
      return cannotRank(error);
    }
    const generator: Brief['generator'] = 'ai';
    progress({ key: 'finish', text: 'Removing secrets and laying out the brief', state: 'running' });

    const { body: rest, summaries } = extractSourceSummaries(body);
    for (const source of sources) {
      const written = source.items ? summaries.get(source.name.toLowerCase()) : undefined;
      if (written) source.summary = written;
      source.summary = redact(source.summary ?? '');
    }
    body = rest;

    const table = renderSources(sources);
    const markdown = redact(body.includes(SOURCES_MARKER) ? body.replace(SOURCES_MARKER, () => table) : `${body}\n\n### Sources\n${table}`);
    const brief = store.addBrief({ kind, trigger, generator, markdown, sources }, now);
    progress({ key: 'finish', text: 'Brief ready', state: 'done' });
    return brief;
  }

  /**
   * The skill's budget: one live pull per toolkit per day, evening and night briefs never pull, a 429 stops that toolkit for the day.
   * An afternoon brief reads like a morning one: today's cache if there is one, a pull if there isn't.
   */
  private async gather(kind: Kind, date: string, now: Date, timeZone: string, refresh: boolean, progress: OnProgress, { slugs = selectedToolkits(this.deps.store), keepFailures = true }: { slugs?: string[]; keepFailures?: boolean } = {}) {
    const { store } = this.deps;
    const gateway = this.deps.gateway();
    const facts: Record<string, unknown[]> = {};
    const sources: SourceReport[] = [];
    // Every brief reads one day: today, or tomorrow for a night brief.
    const day = briefDay(now, timeZone, kind);
    if (!slugs.length) progress({ key: 'tools', text: 'No tools selected, so there is nothing to scan', state: 'skip' });

    // Asked for only when a tool really needs reading, so a fully cached brief makes no Composio calls at all.
    let accountList: ReturnType<BriefDeps['accounts']> | null = null;
    const accounts = () => (accountList ??= this.deps.accounts(gateway!, refresh));

    for (const slug of slugs) {
      const toolkit = toolkitBySlug(slug);
      if (!toolkit) continue;
      const key = `tool:${slug}`;
      const name = toolkit.name;
      const report = (status: SourceReport['status'], items = 0, detail?: string) => {
        sources.push({ toolkit: slug, name, status, items, ...(detail ? { detail } : {}) });
        const found = items ? plural(items, 'item') : 'nothing new';
        const step: Record<SourceReport['status'], [string, ProgressStateOf]> = {
          live: [`Scanned ${name}: ${found} pulled fresh`, 'done'],
          cache: [`${name}: reusing today's copy, ${found}`, 'done'],
          rate_limited: [`${name} is rate limited today, so it was skipped${items ? ` after ${found}` : ''}`, 'warn'],
          error: [`${name} couldn't be read${detail ? `: ${detail}` : ''}`, 'warn'],
          not_connected: [`${name} isn't connected${detail ? ` (${detail})` : ''}`, 'skip'],
          no_cache: [`${name}: ${kind} briefs don't pull, and there's no copy from today`, 'skip'],
        };
        progress({ key, text: step[status][0], state: step[status][1] });
      };
      progress({ key, text: `Scanning ${name}…`, state: 'running' });
      const kept = (items: unknown[]) => toolkit.keep?.(items, now, timeZone, day) ?? items;

      // What's on the phone costs nothing to read and changes all day, so every brief reads it fresh.
      if (toolkit.phone) {
        const { phone } = this.deps;
        try {
          if (!phone?.supports(toolkit.phone)) {
            report('not_connected', 0, 'not on this phone');
          } else if ((await phone.access(toolkit.phone)) !== 'granted') {
            report('not_connected', 0, `allow access to it in Settings`);
          } else {
            facts[slug] = kept(redactDeep(await toolkit.collect(phone, now, timeZone)));
            report('live', facts[slug].length);
          }
        } catch (error) {
          report('error', 0, redact(error instanceof Error ? error.message : String(error)).slice(0, 160));
        }
        continue;
      }

      const cached = store.getPull(date, slug);
      if (cached?.status === 'rate_limited') {
        report('rate_limited');
        continue;
      }
      const refetching = refresh && !neverPulls(kind);
      if (cached?.status === 'ok' && !refetching) {
        facts[slug] = kept(cached.items);
        report('cache', facts[slug].length, cached.detail);
        continue;
      }
      // A failing tool is left alone for a while, instead of being called again by every brief.
      if (cached?.status === 'failed' && !refetching && (neverPulls(kind) || now.getTime() - Date.parse(cached.fetchedAt!) < FAILURE_RETRY_MS)) {
        report('error', 0, cached.detail);
        continue;
      }
      if (neverPulls(kind)) {
        report('no_cache');
        continue;
      }
      if (!gateway) {
        report('not_connected', 0, 'Composio is not set up');
        continue;
      }
      let owned: ConnectedAccount[] = [];
      if (!toolkit.noAuth) {
        try {
          owned = (await accounts()).filter((a) => a.toolkit === slug);
        } catch (error) {
          report('error', 0, redact(error instanceof Error ? error.message : String(error)).slice(0, 160));
          continue;
        }
        if (!owned.length) {
          report('not_connected');
          continue;
        }
      }

      const items: unknown[] = [];
      const failures: string[] = [];
      let rateLimited = false;
      for (const account of toolkit.noAuth ? [null] : owned) {
        try {
          items.push(...redactDeep(await toolkit.collect(gateway, account, now, timeZone)));
        } catch (error) {
          if (error instanceof RateLimitError) {
            rateLimited = true;
            break;
          }
          failures.push(redact(error instanceof Error ? error.message : String(error)).slice(0, 160));
        }
      }

      if (rateLimited) {
        store.savePull(date, slug, { status: 'rate_limited', items: [] }, now);
        report('rate_limited', kept(items).length);
        if (items.length) facts[slug] = kept(items);
      } else if (failures.length && !items.length) {
        const detail = failures.join('; ');
        if (cached?.status === 'ok') {
          // A failed refetch keeps the data from earlier today.
          facts[slug] = kept(cached.items);
          report('cache', facts[slug].length, `Refetch failed: ${detail}`);
        } else {
          if (keepFailures) store.savePull(date, slug, { status: 'failed', items: [], detail }, now);
          report('error', 0, detail);
        }
      } else {
        const detail = failures.length ? `Some accounts failed: ${failures.join('; ')}` : undefined;
        store.savePull(date, slug, { status: 'ok', items, ...(detail ? { detail } : {}) }, now);
        facts[slug] = kept(items);
        report('live', facts[slug].length, detail);
      }
    }
    return { facts, sources };
  }
}
