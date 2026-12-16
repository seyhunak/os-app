import type { PhoneAccess, PhoneData, PhoneSource, PhoneSync, NewItem, PlanEvent, SyncEvent, SyncReminder } from '../src/core/phone';
import { localDay } from '../src/core/goals';

type Stored<T> = Omit<T, 'inHome' | 'repeats'> & { home: string; repeats?: boolean };

/** Apple Calendar and Reminders in memory. Items can be changed, hidden or made to fail as the real ones would. */
export class FakeApple implements PhoneSync {
  homes = new Set<string>();
  events_ = new Map<string, Stored<SyncEvent>>();
  reminders_ = new Map<string, Stored<SyncReminder>>();
  /** Ids iCloud hasn't delivered yet. */
  late = new Set<string>();
  writes: string[] = [];
  fail: PhoneSource | null = null;
  canCreate = true;
  access: Record<PhoneSource, PhoneAccess> = { calendar: 'granted', reminders: 'granted' };
  /** Runs while a reminder is being created, before its id comes back. */
  whileCreating: (() => Promise<unknown>) | null = null;
  /** Writing this item fails, as EventKit can for one item alone. */
  failOn: string | null = null;
  private next = 1;

  phone: PhoneData = {
    supports: () => true,
    access: async (s) => this.access[s],
    requestAccess: async (s) => this.access[s],
    events: async () => [],
    reminders: async () => [],
    sync: this,
  };

  async hasHome(_: PhoneSource, id: string) { return this.homes.has(id); }
  async createHome(source: PhoneSource) {
    if (!this.canCreate) return null;
    const id = `${source}-home-${this.next++}`;
    this.homes.add(id);
    return id;
  }
  private read<T extends { id: string; home: string }>(source: PhoneSource, all: Map<string, T>, home: string, ids: string[]) {
    if (this.fail === source) throw new Error('EventKit failed');
    return [...all.values()].filter((i) => !this.late.has(i.id) && (i.home === home || ids.includes(i.id))).map(({ home: h, ...i }) => ({ ...i, inHome: h === home }));
  }
  async events(home: string, ids: string[]) { return this.read('calendar', this.events_, home, ids) as SyncEvent[]; }
  async reminders(home: string, ids: string[]) { return this.read('reminders', this.reminders_, home, ids) as SyncReminder[]; }
  async createEvent(home: string, item: NewItem<SyncEvent>) {
    if (this.failOn === item.title) throw new Error('EventKit failed');
    const id = `e${this.next++}`;
    this.events_.set(id, { ...item, id, home });
    this.writes.push(`create event ${item.title}`);
    return id;
  }
  async createBlock(home: string, { marker, title, notes, start }: PlanEvent) {
    const id = `p${this.next++}`;
    const d = new Date(start);
    this.events_.set(id, { id, home, marker, title, notes, start, day: localDay(d) });
    this.writes.push(`create block ${title}`);
    return id;
  }
  async updateEvent(id: string, change: Partial<SyncEvent>) {
    if (this.failOn === this.events_.get(id)!.title) throw new Error('EventKit failed');
    Object.assign(this.events_.get(id)!, change);
    this.writes.push(`update event ${Object.keys(change).join(',')}`);
  }
  async createReminder(home: string, item: NewItem<SyncReminder>) {
    if (this.failOn === item.title) throw new Error('EventKit failed');
    const id = `r${this.next++}`;
    this.reminders_.set(id, { ...item, id, home });
    this.writes.push(`create reminder ${item.title}`);
    const hook = this.whileCreating;
    this.whileCreating = null;
    await hook?.();
    return id;
  }
  async updateReminder(id: string, change: Partial<SyncReminder>) {
    if (this.failOn === this.reminders_.get(id)!.title) throw new Error('EventKit failed');
    Object.assign(this.reminders_.get(id)!, change);
    this.writes.push(`update reminder ${Object.keys(change).join(',')}`);
  }
  async remove(source: PhoneSource, id: string) {
    (source === 'calendar' ? this.events_ : this.reminders_).delete(id);
    this.writes.push(`remove ${id}`);
  }

  get event() { return [...this.events_.values()][0]!; }
  reminder(title: string) { return [...this.reminders_.values()].find((r) => r.title === title)!; }
  /** Reminders for deliverables, or of the user's own: everything but the goals. */
  get work() { return [...this.reminders_.values()].filter((r) => !r.marker?.startsWith('os://goal/')); }
  /** Reminders for goals. */
  get goals() { return [...this.reminders_.values()].filter((r) => r.marker?.startsWith('os://goal/')); }
  titles() { return this.work.map((r) => r.title); }
  /** Something the user adds in Apple's own apps, in OS's list or calendar unless told otherwise. */
  addReminder(title: string, over: Partial<Stored<SyncReminder>> = {}) {
    const id = `mine${this.next++}`;
    const item = { id, marker: null, title, due: null, done: false, home: [...this.homes].find((h) => h.startsWith('reminders'))!, ...over };
    this.reminders_.set(id, item);
    return item;
  }
  addEvent(title: string, day: string, over: Partial<Stored<SyncEvent>> = {}) {
    const id = `mine${this.next++}`;
    const item = { id, marker: null, title, notes: '', day, home: [...this.homes].find((h) => h.startsWith('calendar'))!, ...over };
    this.events_.set(id, item);
    return item;
  }
}
