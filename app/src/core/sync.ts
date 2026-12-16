/**
 * Keeps goals in Apple Calendar and Reminders, both ways: the deadline as an event, and the goal and
 * its deliverables as reminders. What the user adds to OS's own list or calendar becomes a goal.
 *
 * OS's store holds the goal and Apple holds a copy. Each item remembers what both sides last agreed
 * on, so a change on either side is told apart from no change, field by field. When both sides
 * changed the same thing, Apple's wins. OS only ever touches items carrying its own marker, which is
 * also how it takes on one the user added, and never deletes a goal or deliverable because of what it finds here.
 */

import { promise } from './commit';
import type { AppleLink, LinkKind, Store } from './db';
import { dueDay, localDay, MAX_OPEN, TEXT_LIMIT, type Deliverable, type Goal } from './goals';
import type { Block } from './plan';
import { deliverableMarker, goalMarker, isPlan, planMarker, type PhoneData, type PhoneSource, type PhoneSync, type SyncEvent, type SyncReminder } from './phone';

type EventBase = Pick<SyncEvent, 'title' | 'notes' | 'day'>;
type ReminderBase = Pick<SyncReminder, 'title' | 'due' | 'done'>;
/** On the base of an item the user added, until OS's marker is on it. */
type Unmarked = { unmarked?: true };
/** An item in OS's own list or calendar, as far as taking it on goes. */
type Added = { id: string; marker: string | null; title: string; inHome: boolean; repeats?: boolean; day: string | null; base: EventBase | ReminderBase };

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
  reminders: 'Reminders needs iCloud turned on, or a list on this phone, to hold your goals.',
};
const ON = 'apple_sync';
const PROBLEMS = 'apple_sync_problems';
const homeKey = (source: PhoneSource) => `apple_sync_${source}_home`;
/** Set from when a home is made again until everything is back in it. */
const remakingKey = (source: PhoneSource) => `apple_sync_${source}_remaking`;

const REMINDER_KINDS = ['goals', 'reminders'] as const;
const kindsIn = (source: PhoneSource): readonly LinkKind[] => (source === 'calendar' ? ['calendar'] : REMINDER_KINDS);
const markerOf = (kind: LinkKind, uid: string) => (kind === 'reminders' ? deliverableMarker(uid) : goalMarker(uid));

/** A name from Apple's apps as OS keeps it. */
// The cut can leave half an emoji, which the database couldn't hold.
const nameOf = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, TEXT_LIMIT).replace(/[\uD800-\uDBFF]$/, '').trim();
/** `text`, unless it's only a shorter or tidier form of the name already there. */
const titleOver = (there: string, text: string) => (nameOf(there) === text ? there : text);

const eventFor = (g: Goal): Omit<EventBase, 'day'> => ({
  title: g.commitment ? promise(g.commitment.what, g.commitment.who) : g.text,
  notes: [g.text, ...((shown) => (shown.length ? ['', 'What must I deliver by the deadline?', ...shown.map((d) => `- ${d.text}`)] : []))(g.deliverables.filter((d) => !d.hidden))].join('\n'),
});

/** The item for a goal or deliverable: by the id Apple gave it, then by its marker, since iCloud can change ids. */
function find<T extends { id: string; marker: string | null }>(items: T[], appleId: string | null, marker: string): T | 'lost' | null {
  const known = appleId ? items.find((i) => i.id === appleId) : undefined;
  if (known?.marker === marker) return known;
  return items.find((i) => i.marker === marker) ?? (known ? 'lost' : null);
}

/** A goal or deliverable, and which of its items in Apple's apps is meant. */
interface Row {
  kind: LinkKind;
  id: number;
  uid: string;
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

  /** How many items each app has waiting for room among the open goals. */
  private waiting: Record<PhoneSource, number> = { calendar: 0, reminders: 0 };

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

  /**
   * Removes everything OS added to Apple's apps. False when some of it couldn't be. What the user
   * added there stays, and with `forGood` it loses OS's marker too.
   */
  removeAll(forGood = false): Promise<boolean> {
    const done = this.lock.then(() => this.clear(forGood));
    this.lock = done.catch(() => undefined);
    return done;
  }

  /**
   * Puts planned time in OS's own calendar, whether or not goals are synced. It takes the place of
   * what was planned for that day and hasn't started. False when there's no calendar to put it in.
   */
  plan(day: string, blocks: Block[]): Promise<boolean> {
    const done = this.lock.then(async () => {
      const sync = this.deps.phone?.sync;
      const home = sync && await this.home(sync, 'calendar');
      if (!home) return false;
      const marker = planMarker(day);
      const now = this.deps.now().toISOString();
      const before = (await sync.events(home.id, [])).filter((e) => e.inHome && !e.repeats && e.marker === marker && (e.start ?? '') >= now);
      // The new ones first, so a failure halfway never leaves the day empty.
      for (const b of blocks) await sync.createBlock(home.id, { marker, title: b.title, notes: b.notes, start: b.start.toISOString(), end: b.end.toISOString() });
      for (const e of before) await sync.remove('calendar', e.id);
      return true;
    });
    this.lock = done.catch(() => undefined);
    return done;
  }

  private async pass(): Promise<void> {
    const { phone, store } = this.deps;
    const sync = phone?.sync;
    if (!this.on || !phone || !sync) return;
    const problems = new Set<string>();
    let changed = false;
    const tell = () => { changed = true; };
    this.waiting = { calendar: 0, reminders: 0 };
    const half = async (source: PhoneSource) => {
      try {
        if (!phone.supports(source) || (await phone.access(source)) !== 'granted') return;
        const home = await this.home(sync, source);
        if (!home) problems.add(NO_HOME[source]);
        else if (source === 'calendar') await this.calendar(sync, home, tell);
        else await this.reminders(sync, home, tell);
        if (home) store.deleteSetting(remakingKey(source));
      } catch {
        problems.add(`Couldn't sync with ${APP_NAME[source]}. OS will try again.`);
      }
    };
    // Calendar first, so a deadline moved there reaches the reminders due on it.
    await half('calendar');
    const events = () => JSON.stringify(store.openGoals().map((g) => [g.id, g.text, dueDay(g)]));
    const before = events();
    await half('reminders');
    // A goal renamed or moved in Reminders still has its event to change.
    const after = events();
    if (this.on && after !== before) {
      await half('calendar');
      // And an event that was waiting for room still has its reminder to get.
      if (this.on && events() !== after) await half('reminders');
    }
    const waiting = this.waiting.calendar + this.waiting.reminders;
    if (waiting) problems.add(`${waiting} more in the OS list or calendar ${waiting === 1 ? 'is' : 'are'} waiting. ${MAX_OPEN} open goals is the most, so deliver or delete one first.`);
    // Turned off or erased meanwhile: there's nothing left to report on.
    if (!this.on) return;
    this.report([...problems]);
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

  /** The item, marked as OS's own if it's one the user added and OS has only just taken on. */
  private async mark<T extends { id: string; marker: string | null }>(items: T[], link: AppleLink<unknown>, marker: string, write: (id: string) => Promise<void>): Promise<T | 'lost' | null> {
    const item = find(items, link.appleId, marker);
    if (item !== 'lost' || !(link.base as Unmarked | null)?.unmarked) return item;
    const theirs = items.find((i) => i.id === link.appleId)!;
    if (theirs.marker) return 'lost';
    await write(theirs.id);
    theirs.marker = marker;
    return theirs;
  }

  /** Deletes the items of goals and deliverables deleted in OS. */
  private async removals(sync: PhoneSync, source: PhoneSource, items: Array<{ id: string; marker: string | null; repeats?: boolean }>): Promise<void> {
    const { store } = this.deps;
    for (const kind of kindsIn(source)) {
      for (const r of store.listRemovals(kind)) {
        const item = find(items, r.appleId, markerOf(kind, r.uid));
        if (item === 'lost') store.leaveAlone(source, r.appleId!);
        // Made to repeat by the user: only one of them would go, so the series is left to them.
        else if (item?.repeats && source === 'calendar') store.leaveAlone(source, item.id);
        else if (item) await sync.remove(source, item.id);
        store.removalDone(r.key);
      }
    }
  }

  private ids(source: PhoneSource, rows: Row[]): string[] {
    const { store } = this.deps;
    return [...rows.map((r) => store.getLink(r.kind, r.id)?.appleId), ...kindsIn(source).flatMap((k) => store.listRemovals(k)).map((r) => r.appleId)].filter((id): id is string => Boolean(id));
  }

  /** Ties an item the user added to a goal. It's marked when the goal is synced. */
  private tie(source: PhoneSource, goalId: number, item: Added): void {
    this.deps.store.saveLink<(EventBase | ReminderBase) & Unmarked>(source === 'calendar' ? 'calendar' : 'goals', goalId, { appleId: item.id, base: { ...item.base, unmarked: true }, theirs: true });
  }

  /**
   * What the user added to OS's own list or calendar that isn't in OS yet. One named like an open
   * goal becomes that goal's item if it has none. Any other namesake is a copy, and left alone.
   */
  private added(source: PhoneSource, items: Added[], changed: () => void): Added[] {
    const { store } = this.deps;
    const kind = source === 'calendar' ? 'calendar' : 'goals';
    const known = store.knownAppleIds(source);
    const key = (name: string) => nameOf(name).toLowerCase();
    const open = store.openGoals();
    const names = new Set(open.flatMap((g) => [g.text, eventFor(g).title, ...g.deliverables.map((d) => d.text)]).map(key));
    const fresh: Added[] = [];
    for (const item of items) {
      if (!item.inHome || item.marker || item.repeats || known.has(item.id) || !key(item.title)) continue;
      const name = key(item.title);
      if (!names.has(name)) {
        names.add(name);
        fresh.push(item);
        continue;
      }
      const goal = open.find((g) => key(g.text) === name && !store.getLink(kind, g.id)?.appleId && g[source === 'calendar' ? 'event' : 'reminder'] === 'ok');
      // A copy of one that's only waiting for room waits with it.
      if (!goal) {
        if (!fresh.some((f) => key(f.title) === name)) store.leaveAlone(source, item.id);
        continue;
      }
      this.tie(source, goal.id, item);
      if (item.day && !dueDay(goal)) {
        this.move(goal, item.day);
        changed();
      }
    }
    return fresh;
  }

  /** Makes goals of what the user added, as far as there's room, and returns them. */
  private takeOn(source: PhoneSource, items: Added[], changed: () => void): Goal[] {
    const { store, now } = this.deps;
    const fresh = this.added(source, items, changed);
    const room = Math.max(0, MAX_OPEN - store.openGoals().length);
    this.waiting[source] += Math.max(0, fresh.length - room);
    return fresh.slice(0, room).map((item) => {
      const goal = store.addGoal({ text: nameOf(item.title), commitment: null, day: item.day }, now());
      this.tie(source, goal.id, item);
      changed();
      return goal;
    });
  }

  /** Moves a goal's day. Someone told the old one needs telling again. */
  private move(goal: Goal, day: string | null): void {
    const c = goal.commitment;
    this.deps.store.updateGoal(goal.id, {
      text: goal.text,
      commitment: c && day ? { ...c, by: day, sentAt: null } : c,
      day,
      movedInCalendar: (c !== null && c.sentAt !== null) || goal.movedInCalendar,
    });
  }

  /**
   * Two or more missing with none of the others there looks like iCloud still filling the list, not
   * like someone deleting them, so nothing is concluded from it yet.
   */
  private late(rows: Row[], items: Array<{ id: string; marker: string | null }>): boolean {
    let missing = 0;
    for (const r of rows) {
      const link = this.deps.store.getLink(r.kind, r.id);
      if (!link || link.lost) continue;
      if (find(items, link.appleId, markerOf(r.kind, r.uid))) return false;
      if (link.appleId) missing += 1;
    }
    return missing >= 2;
  }

  private async calendar(sync: PhoneSync, home: { id: string; remade: boolean }, changed: () => void): Promise<void> {
    const { store } = this.deps;
    // A goal no one expects has no deadline, so only one the user gave an event has one.
    const having = () => store.openGoals().filter((g) => {
      const link = store.getLink('calendar', g.id);
      return g.commitment || link?.appleId || link?.theirs;
    });
    const goals = having();
    const rows = (list: Goal[]): Row[] => list.map((g) => ({ kind: 'calendar', id: g.id, uid: g.uid }));
    const items = await sync.events(home.id, this.ids('calendar', rows(goals)));
    await this.removals(sync, 'calendar', items);
    const late = this.late(rows(goals.filter((g) => g.event === 'ok')), items);
    const today = localDay(this.deps.now());
    this.waiting.calendar = 0;
    this.takeOn('calendar', items.filter((i) => i.day >= today).map((i) => ({ ...i, base: { title: i.title, notes: i.notes, day: i.day } })), changed);

    await this.each(having(), async ({ id }) => {
      // Read again each time: the user may have changed it while Apple was answering.
      let goal = store.getGoal(id);
      const link = store.getLink<EventBase>('calendar', id);
      if (!goal || goal.deliveredAt || !link || link.lost) return;
      const marker = goalMarker(goal.uid);
      const item = await this.mark(items, link, marker, (itemId) => sync.updateEvent(itemId, { marker }));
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
        const day = dueDay(goal);
        if (!day) return;
        const want = { ...eventFor(goal), day };
        const appleId = await sync.createEvent(home.id, { marker, ...want });
        if (!store.saveLink<EventBase>('calendar', id, { appleId, base: want, theirs: false })) await sync.remove('calendar', appleId);
        return;
      }
      if (goal.event === 'removed') {
        store.setEventRemoved(id, false);
        changed();
      }
      const base = link.base ?? { title: item.title, notes: item.notes, day: item.day };
      // An event the user made is named after the goal, not the promise, so its name goes both ways.
      const { theirs } = link;
      const name = nameOf(item.title);
      if (theirs && item.title !== base.title && name && name !== goal.text) {
        store.updateGoal(id, { ...goal, text: name });
        goal = store.getGoal(id)!;
        changed();
      }
      if (item.day !== base.day && item.day !== dueDay(goal)) {
        this.move(goal, item.day);
        goal = store.getGoal(id)!;
        changed();
      }
      const day = dueDay(goal) ?? item.day;
      if (theirs) {
        const want: EventBase = { title: titleOver(item.title, goal.text), notes: item.notes, day };
        const write = difference<EventBase>({ title: item.title, notes: item.notes, day: item.day }, want);
        if (Object.keys(write).length) await sync.updateEvent(item.id, write);
        store.saveLink<EventBase>('calendar', id, { appleId: item.id, base: want });
        return;
      }
      const want = { ...eventFor(goal), day };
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
    const done = store.deliveredGoals();
    const goalRows = (list: Goal[]): Row[] => list.map((g) => ({ kind: 'goals', id: g.id, uid: g.uid }));
    const workRows = (list: Deliverable[]): Row[] => list.map((d) => ({ kind: 'reminders', id: d.id, uid: d.uid }));
    /** Deliverables of open goals, which only a goal someone expects has. */
    const work = () => store.openGoals().filter((g) => g.commitment).flatMap((g) => g.deliverables);
    /** Delivered goals whose reminder isn't completed yet. */
    const finishing = (list: Goal[]) => list.filter((g) => {
      const link = store.getLink<ReminderBase>('goals', g.id);
      return link?.appleId && !link.lost && link.base && !link.base.done;
    });
    /** Deliverables of delivered goals whose reminder isn't completed yet. */
    const closing = () => store.deliveredGoals().flatMap((g) => g.deliverables).filter((d) => {
      const link = store.getLink<ReminderBase>('reminders', d.id);
      return link?.appleId && !link.lost && link.base && !link.base.done && (link.closed || d.doneAt);
    });
    const open = store.openGoals();
    const items = await sync.reminders(home.id, this.ids('reminders', [...goalRows([...open, ...finishing(done)]), ...workRows([...work(), ...closing()])]));
    await this.removals(sync, 'reminders', items);
    const late = this.late([...goalRows(open.filter((g) => g.reminder === 'ok')), ...workRows(work().filter((d) => !d.hidden))], items);
    this.waiting.reminders = 0;

    // Delivered in OS: ticked here. Unticked here: open again.
    await this.each(done, async ({ id, uid }) => {
      const link = store.getLink<ReminderBase>('goals', id);
      if (!link?.base || link.lost || !store.getGoal(id)?.deliveredAt) return;
      const item = find(items, link.appleId, goalMarker(uid));
      if (!item || item === 'lost') return;
      if (!link.base.done) {
        if (!item.done) await sync.updateReminder(item.id, { done: true });
        // It may be opened again before this pass is over, which then has to be written.
        item.done = true;
        store.saveLink<ReminderBase>('goals', id, { appleId: item.id, base: { ...link.base, done: true } });
      } else if (!item.done) {
        if (store.openGoals().length >= MAX_OPEN) {
          this.waiting.reminders += 1;
          return;
        }
        store.setDelivered(id, null);
        store.saveLink<ReminderBase>('goals', id, { base: { ...link.base, done: false } });
        changed();
      }
    });

    const syncGoal = async ({ id }: Goal) => {
      let goal = store.getGoal(id);
      const link = store.getLink<ReminderBase>('goals', id);
      if (!goal || goal.deliveredAt || goal.shelved || !link || link.lost) return;
      const marker = goalMarker(goal.uid);
      const item = await this.mark(items, link, marker, (itemId) => sync.updateReminder(itemId, { marker }));
      if (item === 'lost') {
        store.saveLink('goals', id, { lost: true });
        return;
      }
      if (!item) {
        if (goal.reminder === 'removed') return;
        if (link.appleId && !home.remade) {
          if (late) return;
          store.setReminderRemoved(id, true);
          changed();
          return;
        }
        const want: ReminderBase = { title: goal.text, due: dueDay(goal), done: false };
        const appleId = await sync.createReminder(home.id, { marker, ...want });
        if (!store.saveLink<ReminderBase>('goals', id, { appleId, base: want, theirs: false })) await sync.remove('reminders', appleId);
        return;
      }
      if (goal.reminder === 'removed') {
        store.setReminderRemoved(id, false);
        changed();
      }
      const have: ReminderBase = { title: item.title, due: item.due, done: item.done };
      const base = link.base ?? have;
      const name = nameOf(have.title);
      if (have.title !== base.title && name && name !== goal.text) {
        store.updateGoal(id, { ...goal, text: name });
        goal = store.getGoal(id)!;
        changed();
      }
      // A deadline someone expects can't be cleared, only moved.
      if (have.due !== base.due && have.due !== dueDay(goal) && (have.due || !goal.commitment)) {
        this.move(goal, have.due);
        goal = store.getGoal(id)!;
        changed();
      }
      const ticked = have.done && !base.done;
      if (ticked) {
        store.setDelivered(id, now().toISOString());
        changed();
      }
      const want: ReminderBase = { title: titleOver(have.title, goal.text), due: dueDay(goal) ?? have.due, done: ticked };
      const write = difference(have, want);
      if (Object.keys(write).length) await sync.updateReminder(item.id, write);
      store.saveLink<ReminderBase>('goals', id, { appleId: item.id, base: want });
    };
    const theirs = items.filter((i) => !i.done).map((i) => ({ ...i, day: i.due, base: { title: i.title, due: i.due, done: false } }));
    this.added('reminders', theirs, changed);
    await this.each(store.openGoals(), syncGoal);
    // After the ticks, which make room.
    await this.each(this.takeOn('reminders', theirs, changed), syncGoal);

    // A delivered goal's open reminders are completed once, with any ticked just before it was
    // delivered, and then it's left alone.
    for (const d of closing()) {
      const link = store.getLink<ReminderBase>('reminders', d.id);
      const item = link && find(items, link.appleId, deliverableMarker(d.uid));
      if (!link?.base || !item || item === 'lost' || item.done || !store.getGoal(d.goalId)?.deliveredAt) continue;
      await sync.updateReminder(item.id, { done: true });
      item.done = true;
      store.saveLink<ReminderBase>('reminders', d.id, { appleId: item.id, base: { ...link.base, done: true } });
    }

    await this.each(work(), async ({ id, goalId }) => {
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
      const title = nameOf(have.title);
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

  private async clear(forGood: boolean): Promise<boolean> {
    const { store, phone } = this.deps;
    const sync = phone?.sync;
    if (!sync) return true;
    const goals = [...store.openGoals(), ...store.deliveredGoals(), ...store.earlierGoals()];
    let all = true;
    for (const source of SOURCES) {
      const rows: Array<Row & { theirs?: boolean }> = goals.map((g) => ({ kind: source === 'calendar' ? 'calendar' : 'goals', id: g.id, uid: g.uid, theirs: store.getLink(source === 'calendar' ? 'calendar' : 'goals', g.id)?.theirs }));
      if (source === 'reminders') rows.push(...goals.flatMap((g) => g.deliverables).map((d) => ({ kind: 'reminders' as const, id: d.id, uid: d.uid })));
      const saved = store.getSetting(homeKey(source));
      const links = rows.map((r) => ({ ...r, marker: markerOf(r.kind, r.uid), link: store.getLink(r.kind, r.id) as AppleLink<unknown> | null }));
      // Nothing was ever added here, so there's nothing to ask for.
      if (!saved) continue;
      try {
        if ((await phone!.access(source)) !== 'granted') throw new Error('no access');
        const ids = this.ids(source, rows);
        const items: Array<{ id: string; marker: string | null; inHome: boolean }> = source === 'calendar' ? await sync.events(saved, ids) : await sync.reminders(saved, ids);
        await this.removals(sync, source, items);
        for (const { marker, link, theirs } of links) {
          const item = find(items, link?.appleId ?? null, marker);
          if (!item || item === 'lost') continue;
          if (!theirs) await sync.remove(source, item.id);
          else if (forGood) await (source === 'calendar' ? sync.updateEvent(item.id, { marker: null }) : sync.updateReminder(item.id, { marker: null }));
        }
        if (source === 'calendar') for (const item of items) if (item.inHome && isPlan(item)) await sync.remove(source, item.id);
        store.clearLinks(source);
      } catch {
        all = false;
      }
    }
    return all;
  }
}
