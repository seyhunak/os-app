/**
 * Data that lives on this phone, read without Composio: the iPhone's calendars and Reminders.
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
}
