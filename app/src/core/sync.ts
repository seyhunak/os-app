/**
 * Keeps deadlines in Apple Calendar and deliverables in Apple Reminders, both ways.
 *
 * OS's store holds the goal and Apple holds a copy. Each item remembers what both sides last agreed
 * on, so a change on either side is told apart from no change, field by field. When both sides
 * changed the same thing, Apple's wins. OS only ever touches items carrying its own marker, and
 * never deletes a goal or deliverable because of what it finds here.
 */

import { promise } from './commit';
import type { AppleLink, Store } from './db';
import { TEXT_LIMIT, type Goal } from './goals';
import { deliverableMarker, goalMarker, type PhoneData, type PhoneSource, type PhoneSync, type SyncEvent, type SyncReminder } from './phone';

type EventBase = Pick<SyncEvent, 'title' | 'notes' | 'day'>;
type ReminderBase = Pick<SyncReminder, 'title' | 'due' | 'done'>;

export interface AppleSyncDeps {
  store: Store;
  phone?: PhoneData;
  now(): Date;
  /** Told when something changed in Apple's apps changed a goal. */
  onChanged(): void;
}

const SOURCES: PhoneSource[] = ['calendar', 'reminders'];
const APP_NAME: Record<PhoneSource, string> = { calendar: 'Calendar', reminders: 'Reminders' };
const NO_HOME: Record<PhoneSource, string> = {
  calendar: 'Calendar needs iCloud turned on, or a calendar on this phone, to hold your deadlines.',
  reminders: 'Reminders needs iCloud turned on, or a list on this phone, to hold your deliverables.',
};
const ON = 'apple_sync';
const PROBLEMS = 'apple_sync_problems';
const homeKey = (source: PhoneSource) => `apple_sync_${source}_home`;
/** Set from when a home is made again until everything is back in it. */
const remakingKey = (source: PhoneSource) => `apple_sync_${source}_remaking`;

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

export const eventFor = (g: Goal): EventBase => ({
  title: promise(g.commitment!.what, g.commitment!.who),
  notes: [g.text, ...((shown) => (shown.length ? ['', 'What must I deliver by the deadline?', ...shown.map((d) => `- ${d.text}`)] : []))(g.deliverables.filter((d) => !d.hidden))].join('\n'),
  day: g.commitment!.by,
});

/** The item for a goal or deliverable: by the id Apple gave it, then by its marker, since iCloud can change ids. */
function find<T extends { id: string; marker: string | null }>(items: T[], appleId: string | null, marker: string): T | 'lost' | null {
  const known = appleId ? items.find((i) => i.id === appleId) : undefined;
  if (known?.marker === marker) return known;
  return items.find((i) => i.marker === marker) ?? (known ? 'lost' : null);
}

/** The fields of `want` that differ from `have`. */
function difference<T extends object>(have: T, want: T): Partial<T> {
  return Object.fromEntries(Object.entries(want).filter(([k, v]) => have[k as keyof T] !== v)) as Partial<T>;
}

export class AppleSync {
  /** One thing at a time, in order. */
  private lock: Promise<unknown> = Promise.resolve();
  /** A pass waiting to start, which any request until then joins. */
  private queued: Promise<void> | null = null;

  constructor(private readonly deps: AppleSyncDeps) {}

  get on(): boolean {
    return this.deps.store.getSetting(ON) === 'on';
  }

  turn(on: boolean): void {
    this.deps.store.setSetting(ON, on ? 'on' : 'off');
    this.deps.store.deleteSetting(PROBLEMS);
  }

  /** Says what's in the way until the next pass, or until sync is turned on or off. */
  report(problems: string[]): void {
    this.deps.store.setSetting(PROBLEMS, JSON.stringify(problems));
  }

  problems(): string[] {
    return JSON.parse(this.deps.store.getSetting(PROBLEMS) ?? '[]') as string[];
  }

  /** Brings both sides together. Never rejects: a failed pass leaves both as they were for the next one. */
  run(): Promise<void> {
    if (this.queued) return this.queued;
    const pass = this.lock.then(() => {
      this.queued = null;
      return this.pass();
    }).catch(() => undefined);
    this.queued = pass;
    this.lock = pass;
    return pass;
  }

  /** Removes everything OS added to Apple's apps. False when some of it couldn't be. */
  removeAll(): Promise<boolean> {
    const done = this.lock.then(() => this.clear());
    this.lock = done.catch(() => undefined);
    return done;
  }

  private async pass(): Promise<void> {
    const { phone, store } = this.deps;
    const sync = phone?.sync;
    if (!this.on || !phone || !sync) return;
    const problems: string[] = [];
    let changed = false;
    const tell = () => { changed = true; };
    // Calendar first, so a deadline moved there reaches the deliverables due on it.
    for (const source of SOURCES) {
      try {
        if (!phone.supports(source) || (await phone.access(source)) !== 'granted') continue;
        const home = await this.home(sync, source);
        if (!home) problems.push(NO_HOME[source]);
        else if (source === 'calendar') await this.calendar(sync, home, tell);
        else await this.reminders(sync, home, tell);
        if (home) store.deleteSetting(remakingKey(source));
      } catch {
        problems.push(`Couldn't sync with ${APP_NAME[source]}. OS will try again.`);
      }
    }
    // Turned off or erased meanwhile: there's nothing left to report on.
    if (!this.on) return;
    this.report(problems);
    if (changed) this.deps.onChanged();
  }

  /** The calendar or list OS made, made again when it's gone. `remade` means everything in it went with it. */
  private async home(sync: PhoneSync, source: PhoneSource): Promise<{ id: string; remade: boolean } | null> {
    const { store } = this.deps;
    const saved = store.getSetting(homeKey(source));
    if (saved && await sync.hasHome(source, saved)) return { id: saved, remade: store.getSetting(remakingKey(source)) !== null };
    const id = await sync.createHome(source);
    if (!id) return null;
    if (saved) store.setSetting(remakingKey(source), '1');
    store.setSetting(homeKey(source), id);
    return { id, remade: saved !== null };
  }

  /** Does `one` for each row. One that fails doesn't stop the others, but the half still counts as failed. */
  private async each<T>(rows: T[], one: (row: T) => Promise<void>): Promise<void> {
    const errors: unknown[] = [];
    for (const row of rows) {
      try {
        await one(row);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) throw errors[0];
  }

  /** Deletes the items of goals and deliverables deleted in OS. */
  private async removals(sync: PhoneSync, source: PhoneSource, items: Array<{ id: string; marker: string | null }>): Promise<void> {
    const { store } = this.deps;
    for (const r of store.listRemovals(source)) {
      const item = find(items, r.appleId, source === 'calendar' ? goalMarker(r.uid) : deliverableMarker(r.uid));
      if (item && item !== 'lost') await sync.remove(source, item.id);
      store.removalDone(r.uid);
    }
  }

  private ids(source: PhoneSource, rows: number[]): string[] {
    const { store } = this.deps;
    return [...rows.map((id) => store.getLink(source, id)?.appleId), ...store.listRemovals(source).map((r) => r.appleId)].filter((id): id is string => Boolean(id));
  }

  /**
   * Two or more missing with none of the others there looks like iCloud still filling the list, not
   * like someone deleting them, so nothing is concluded from it yet.
   */
  private late(source: PhoneSource, rows: Array<{ id: number; marker: string }>, items: Array<{ id: string; marker: string | null }>): boolean {
    let missing = 0;
    for (const r of rows) {
      const link = this.deps.store.getLink(source, r.id);
      if (!link || link.lost) continue;
      if (find(items, link.appleId, r.marker)) return false;
      if (link.appleId) missing += 1;
    }
    return missing >= 2;
  }

  private async calendar(sync: PhoneSync, home: { id: string; remade: boolean }, changed: () => void): Promise<void> {
    const { store } = this.deps;
    const goals = store.openGoals().filter((g) => g.commitment);
    const items = await sync.events(home.id, this.ids('calendar', goals.map((g) => g.id)));
    await this.removals(sync, 'calendar', items);
    const late = this.late('calendar', goals.filter((g) => g.event === 'ok').map((g) => ({ id: g.id, marker: goalMarker(g.uid) })), items);

    await this.each(goals, async ({ id }) => {
      // Read again each time: the user may have changed it while Apple was answering.
      let goal = store.getGoal(id);
      const link = store.getLink<EventBase>('calendar', id);
      if (!goal?.commitment || goal.deliveredAt || !link || link.lost) return;
      const marker = goalMarker(goal.uid);
      const item = find(items, link.appleId, marker);
      if (item === 'lost') {
        store.saveLink('calendar', id, { lost: true });
        return;
      }
      if (!item) {
        if (goal.event === 'removed') return;
        if (link.appleId && !home.remade) {
          if (late) return;
          store.setEventRemoved(id, true);
          changed();
          return;
        }
        const want = eventFor(goal);
        const appleId = await sync.createEvent(home.id, { marker, ...want });
        if (!store.saveLink<EventBase>('calendar', id, { appleId, base: want })) await sync.remove('calendar', appleId);
        return;
      }
      if (goal.event === 'removed') {
        store.setEventRemoved(id, false);
        changed();
      }
      const base = link.base ?? { title: item.title, notes: item.notes, day: item.day };
      if (item.day !== base.day && item.day !== goal.commitment.by) {
        const told = goal.commitment.sentAt !== null;
        store.updateGoal(id, { text: goal.text, commitment: { ...goal.commitment, by: item.day, sentAt: null }, movedInCalendar: told || goal.movedInCalendar });
        goal = store.getGoal(id)!;
        changed();
      }
      const want = eventFor(goal);
      const change: Partial<EventBase> = {};
      if (want.day !== item.day) change.day = want.day;
      // A title or notes the user rewrote in Calendar are theirs. They're told apart by no longer being what OS wrote.
      for (const key of ['title', 'notes'] as const) if (want[key] !== base[key] && item[key].trim() === base[key].trim()) change[key] = want[key];
      if (Object.keys(change).length) await sync.updateEvent(item.id, change);
      store.saveLink<EventBase>('calendar', id, { appleId: item.id, base: { title: change.title ?? base.title, notes: change.notes ?? base.notes, day: want.day } });
    });
  }

  private async reminders(sync: PhoneSync, home: { id: string; remade: boolean }, changed: () => void): Promise<void> {
    const { store, now } = this.deps;
    const rows = store.openGoals().filter((g) => g.commitment).flatMap((g) => g.deliverables);
    const closing = store.deliveredGoals().flatMap((g) => g.deliverables).filter((d) => {
      const link = store.getLink<ReminderBase>('reminders', d.id);
      return link?.appleId && !link.lost && link.base && !link.base.done && (link.closed || d.doneAt);
    });
    const items = await sync.reminders(home.id, this.ids('reminders', [...rows, ...closing].map((d) => d.id)));
    await this.removals(sync, 'reminders', items);
    const late = this.late('reminders', rows.filter((d) => !d.hidden).map((d) => ({ id: d.id, marker: deliverableMarker(d.uid) })), items);

    // A delivered goal's open reminders are completed once, with any ticked just before it was
    // delivered, and then it's left alone.
    for (const d of closing) {
      const link = store.getLink<ReminderBase>('reminders', d.id);
      const item = link && find(items, link.appleId, deliverableMarker(d.uid));
      if (!link?.base || !item || item === 'lost' || item.done || !store.getGoal(d.goalId)?.deliveredAt) continue;
      await sync.updateReminder(item.id, { done: true });
      store.saveLink<ReminderBase>('reminders', d.id, { appleId: item.id, base: { ...link.base, done: true } });
    }

    await this.each(rows, async ({ id, goalId }) => {
      let d = store.getDeliverable(id);
      const goal = store.getGoal(goalId);
      const link = store.getLink<ReminderBase>('reminders', id);
      if (!d || !link || link.lost || !goal?.commitment || goal.deliveredAt) return;
      const { by } = goal.commitment;
      const marker = deliverableMarker(d.uid);
      const wanted = (): ReminderBase => ({ title: d!.text, due: d!.due ?? by, done: d!.doneAt !== null });
      /** Nothing is left over from delivering, unless the goal was delivered just now, while Apple was answering. */
      const reopened = () => (store.getGoal(goalId)?.deliveredAt ? null : { closed: false });
      const item = find(items, link.appleId, marker);
      if (item === 'lost') {
        store.saveLink('reminders', id, { lost: true });
        return;
      }
      if (!item) {
        if (d.hidden) return;
        if (link.appleId && !home.remade) {
          if (late) return;
          store.updateDeliverable(id, { hidden: true });
          changed();
          return;
        }
        const want = wanted();
        const appleId = await sync.createReminder(home.id, { marker, ...want });
        if (!store.saveLink<ReminderBase>('reminders', id, { appleId, base: want, ...reopened() })) await sync.remove('reminders', appleId);
        return;
      }
      const have: ReminderBase = { title: item.title, due: item.due, done: item.done };
      let base = link.base ?? have;
      // Completed only because its goal was delivered, and the goal is open again.
      if (link.closed && base.done && !d.doneAt) base = { ...base, done: have.done };
      const change: Parameters<Store['updateDeliverable']>[1] = {};
      if (d.hidden) change.hidden = false;
      const title = tidy(have.title).slice(0, TEXT_LIMIT).trim();
      if (have.title !== base.title && title && title !== d.text) change.text = title;
      if (have.due !== base.due) {
        const due = have.due === by ? null : have.due;
        if (due !== d.due) change.due = due;
      }
      if (have.done !== base.done && have.done !== (d.doneAt !== null)) change.doneAt = have.done ? now().toISOString() : null;
      if (Object.keys(change).length) {
        store.updateDeliverable(id, change);
        d = store.getDeliverable(id)!;
        changed();
      }
      const want = wanted();
      const write = difference(have, want);
      if (Object.keys(write).length) await sync.updateReminder(item.id, write);
      store.saveLink<ReminderBase>('reminders', id, { appleId: item.id, base: want, ...reopened() });
    });
  }

  private async clear(): Promise<boolean> {
    const { store, phone } = this.deps;
    const sync = phone?.sync;
    if (!sync) return true;
    const goals = [...store.openGoals(), ...store.deliveredGoals(), ...store.earlierGoals()];
    let all = true;
    for (const source of SOURCES) {
      const rows = source === 'calendar' ? goals.map((g) => ({ id: g.id, marker: goalMarker(g.uid) })) : goals.flatMap((g) => g.deliverables).map((d) => ({ id: d.id, marker: deliverableMarker(d.uid) }));
      const saved = store.getSetting(homeKey(source));
      const links = rows.map((r) => ({ ...r, link: store.getLink(source, r.id) as AppleLink<unknown> | null }));
      // Nothing was ever added here, so there's nothing to ask for.
      if (!saved) continue;
      try {
        if ((await phone!.access(source)) !== 'granted') throw new Error('no access');
        const ids = this.ids(source, rows.map((r) => r.id));
        const items: Array<{ id: string; marker: string | null }> = source === 'calendar' ? await sync.events(saved, ids) : await sync.reminders(saved, ids);
        await this.removals(sync, source, items);
        for (const { marker, link } of links) {
          const item = find(items, link?.appleId ?? null, marker);
          if (item && item !== 'lost') await sync.remove(source, item.id);
        }
        store.clearLinks(source);
      } catch {
        all = false;
      }
    }
    return all;
  }
}
