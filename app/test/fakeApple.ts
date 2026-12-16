import type { PhoneAccess, PhoneData, PhoneSource, PhoneSync, SyncEvent, SyncReminder } from '../src/core/phone';

/** Apple Calendar and Reminders in memory. Items can be changed, hidden or made to fail as the real ones would. */
export class FakeApple implements PhoneSync {
  homes = new Set<string>();
  events_ = new Map<string, SyncEvent & { home: string }>();
  reminders_ = new Map<string, SyncReminder & { home: string }>();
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
    return [...all.values()].filter((i) => !this.late.has(i.id) && (i.home === home || ids.includes(i.id))).map(({ home: _, ...i }) => i);
  }
  async events(home: string, ids: string[]) { return this.read('calendar', this.events_, home, ids) as SyncEvent[]; }
  async reminders(home: string, ids: string[]) { return this.read('reminders', this.reminders_, home, ids) as SyncReminder[]; }
  async createEvent(home: string, item: Omit<SyncEvent, 'id'>) {
    if (this.failOn === item.title) throw new Error('EventKit failed');
    const id = `e${this.next++}`;
    this.events_.set(id, { ...item, id, home });
    this.writes.push(`create event ${item.title}`);
    return id;
  }
  async updateEvent(id: string, change: Partial<SyncEvent>) {
    if (this.failOn === this.events_.get(id)!.title) throw new Error('EventKit failed');
    Object.assign(this.events_.get(id)!, change);
    this.writes.push(`update event ${Object.keys(change).join(',')}`);
  }
  async createReminder(home: string, item: Omit<SyncReminder, 'id'>) {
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
    Object.assign(this.reminders_.get(id)!, change);
    this.writes.push(`update reminder ${Object.keys(change).join(',')}`);
  }
  async remove(source: PhoneSource, id: string) {
    (source === 'calendar' ? this.events_ : this.reminders_).delete(id);
    this.writes.push(`remove ${id}`);
  }

  get event() { return [...this.events_.values()][0]!; }
  reminder(title: string) { return [...this.reminders_.values()].find((r) => r.title === title)!; }
  titles() { return [...this.reminders_.values()].map((r) => r.title); }
}
