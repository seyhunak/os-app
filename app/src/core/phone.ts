/**
 * Data that lives on this phone, reached without Composio: the iPhone's calendars and Reminders.
 * Briefs read them. Goals are also kept in them, both ways, once the user turns that on.
 * The core only sees this interface; src/phone.ts fills it with EventKit through expo-calendar.
 */
export type PhoneSource = 'calendar' | 'reminders';

/** 'undetermined' can still be asked; 'denied' can only be turned on in the phone's Settings. */
export type PhoneAccess = 'granted' | 'denied' | 'undetermined';

export interface PhoneEvent {
  title: string;
  /** ISO times. */
  start: string;
  end: string;
  allDay: boolean;
  /** The calendar's name, such as Home or Work. */
  calendar: string;
  location: string;
  /** Names of the other people invited, not you. */
  attendees: string[];
  /** Its URL field, where OS marks the events it added. */
  url?: string | null;
}

export interface PhoneReminder {
  title: string;
  /** ISO time, or null when it has no due date. */
  due: string | null;
  /** True when it's due on a day, with no time. */
  allDay: boolean;
  /** The list it's on. */
  list: string;
  notes: string;
  /** Its URL field, where OS marks the reminders it added. */
  url?: string | null;
}

// ——— What OS adds ————————————————————————————————————————————————————

const MARK = 'os://';
export const goalMarker = (uid: string) => `${MARK}goal/${uid}`;
export const deliverableMarker = (uid: string) => `${MARK}deliverable/${uid}`;
/** A block of planned time. It's never a goal: sync only takes on items without a marker. */
export const planMarker = (day: string) => `${MARK}plan/${day}`;
export const isPlan = (item: { marker: string | null }) => Boolean(item.marker?.startsWith(`${MARK}plan/`));
/** True for an event or reminder OS added itself, on this phone or another. */
export const addedByOs = (item: { url?: string | null }) => Boolean(item.url?.startsWith(MARK));

/** `value` moved by whole days to `day`, keeping its time of day. As text: EventKit's side refuses a Date. */
export function movedTo(value: string | Date, day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const at = new Date(value);
  at.setFullYear(y, m - 1, d);
  return at.toISOString();
}

/** The first of each id, since every occurrence of a repeating event has the same one. */
export function firstOfEach<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((i) => !seen.has(i.id) && seen.add(i.id));
}

/** What a new item needs. The rest is only known once it's in Apple's app. */
export type NewItem<T> = Omit<T, 'id' | 'inHome' | 'repeats'>;

interface SyncItem {
  id: string;
  /** In OS's own calendar or list, rather than moved to another. */
  inHome: boolean;
  repeats?: boolean;
}

export interface SyncEvent extends SyncItem {
  /** Its URL field. Only a matching marker makes an item OS's own. */
  marker: string | null;
  title: string;
  notes: string;
  /** The local day it starts on, YYYY-MM-DD. */
  day: string;
  /** When it starts, as an ISO time. */
  start?: string;
}

/** Planned time, as a new event in OS's calendar. Times are ISO. */
export interface PlanEvent {
  marker: string;
  title: string;
  notes: string;
  start: string;
  end: string;
}

export interface SyncReminder extends SyncItem {
  marker: string | null;
  title: string;
  /** The local day it's due, or null. */
  due: string | null;
  done: boolean;
}

/** Writing to Apple Calendar and Reminders. OS keeps what it adds in a calendar and a list of its own. */
export interface PhoneSync {
  hasHome(source: PhoneSource, id: string): Promise<boolean>;
  /** Makes OS's calendar or list in iCloud, else on the phone. Null when neither can hold one. */
  createHome(source: PhoneSource): Promise<string | null>;
  /** Everything in OS's calendar, and these ids wherever they are now. Throws when it can't be read. */
  events(homeId: string, ids: string[]): Promise<SyncEvent[]>;
  reminders(homeId: string, ids: string[]): Promise<SyncReminder[]>;
  createEvent(homeId: string, item: NewItem<SyncEvent>): Promise<string>;
  /** An event with a time, rather than a whole day. */
  createBlock(homeId: string, item: PlanEvent): Promise<string>;
  /** A new day keeps the event's time and length. */
  updateEvent(id: string, change: Partial<Pick<SyncEvent, 'title' | 'notes' | 'day' | 'marker'>>): Promise<void>;
  createReminder(homeId: string, item: NewItem<SyncReminder>): Promise<string>;
  updateReminder(id: string, change: Partial<Pick<SyncReminder, 'title' | 'due' | 'done' | 'marker'>>): Promise<void>;
  remove(source: PhoneSource, id: string): Promise<void>;
}

export interface PhoneData {
  /** Whether this phone has the source at all. Reminders are iPhone only. */
  supports(source: PhoneSource): boolean;
  access(source: PhoneSource): Promise<PhoneAccess>;
  /** Shows the system prompt if it can still be asked, and returns the answer. */
  requestAccess(source: PhoneSource): Promise<PhoneAccess>;
  /** Events overlapping [start, end), across every calendar on the phone. */
  events(start: Date, end: Date): Promise<PhoneEvent[]>;
  /** Reminders not yet done, across every list. */
  reminders(): Promise<PhoneReminder[]>;
  /** Keeping goals in Apple's apps. Missing where the phone can't. */
  sync?: PhoneSync;
}
