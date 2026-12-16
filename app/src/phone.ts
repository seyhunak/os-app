import { Platform } from 'react-native';
import * as Calendar from 'expo-calendar';
import { addDays, localDay } from './core/goals';
import { firstOfEach, movedTo, type PhoneAccess, type PhoneData, type PhoneEvent, type PhoneReminder, type PhoneSource, type PhoneSync, type SyncEvent, type SyncReminder } from './core/phone';

/** Enough for a week of meetings, without asking EventKit for every attendee of a crowded calendar. */
const EVENTS_READ = 60;

const iso = (value: string | Date | null | undefined): string | null => {
  if (!value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
};

const toAccess = (response: Calendar.PermissionResponse): PhoneAccess =>
  response.granted ? 'granted' : response.canAskAgain ? 'undetermined' : 'denied';

// ——— Writing —————————————————————————————————————————————————————————

const HOME_TITLE = 'OS';
const HOME_COLOR = '#C8A24B';
/** EventKit looks at four years at most. A deadline outside these reads as removed, which loses nothing. */
const YEARS_BACK = 1;
const YEARS_AHEAD = 2;

const entity = (source: PhoneSource) => (source === 'calendar' ? Calendar.EntityTypes.EVENT : Calendar.EntityTypes.REMINDER);
const midnight = (day: string) => new Date(`${day}T00:00:00`).toISOString();
const dayOf = (value: string | Date | null | undefined) => {
  const at = iso(value);
  return at ? localDay(new Date(at)) : null;
};
const isMissing = (error: unknown) => /NOT_?FOUND/i.test(String((error as { code?: unknown } | null)?.code ?? ''));

/**
 * Events and reminders as OS's goals use them. An event's `id` here isn't the one EventKit looks
 * events up by, so what was last read is kept, and changes are written through it.
 */
function appleItems(): PhoneSync {
  const events = new Map<string, Calendar.ExpoCalendarEvent>();
  const reminders = new Map<string, Calendar.ExpoCalendarReminder>();
  const known = <T,>(map: Map<string, T>, id: string): T => {
    const item = map.get(id);
    if (!item) throw new Error('Read it before changing it');
    return item;
  };
  const toEvent = (e: Calendar.ExpoCalendarEvent, inHome: boolean): SyncEvent => ({ id: e.id, inHome, repeats: Boolean(e.recurrenceRule), marker: e.url ?? null, title: e.title ?? '', notes: e.notes ?? '', day: dayOf(e.startDate) ?? '', start: iso(e.startDate) ?? '' });
  const toReminder = (r: Calendar.ExpoCalendarReminder, inHome: boolean): SyncReminder => ({ id: r.id!, inHome, repeats: Boolean(r.recurrenceRule), marker: r.url ?? null, title: r.title ?? '', due: dayOf(r.dueDate), done: Boolean(r.completed) });

  return {
    async hasHome(source, id) {
      return (await Calendar.getCalendars(entity(source))).some((c) => c.id === id);
    },

    async createHome(source) {
      const sources = Calendar.getSourcesSync();
      // Never a Google or work account: colleagues could see it there.
      const places = [
        ...sources.filter((s) => s.type === Calendar.SourceType.CALDAV && /icloud/i.test(s.name)),
        ...sources.filter((s) => s.type === Calendar.SourceType.LOCAL),
      ];
      for (const place of places) {
        try {
          return (await Calendar.createCalendar({ title: HOME_TITLE, color: HOME_COLOR, entityType: entity(source), sourceId: place.id })).id;
        } catch {
          // iCloud can be on with Calendars or Reminders off. Try the next place.
        }
      }
      return null;
    },

    async events(homeId, ids) {
      const now = new Date();
      const from = new Date(now.getFullYear() - YEARS_BACK, now.getMonth(), now.getDate());
      const to = new Date(now.getFullYear() + YEARS_AHEAD, now.getMonth(), now.getDate());
      const found = new Map(firstOfEach(await Calendar.listEvents([homeId], from, to)).map((e) => [e.id, e]));
      const inHome = new Set(found.keys());
      if (ids.some((id) => !found.has(id))) {
        // Moved to another calendar, perhaps. Only then is everything looked through.
        const all = (await Calendar.getCalendars(Calendar.EntityTypes.EVENT)).filter((c) => c.allowsModifications).map((c) => c.id);
        for (const e of all.length ? firstOfEach(await Calendar.listEvents(all, from, to)) : []) if (ids.includes(e.id) || e.url?.startsWith('os://')) found.set(e.id, e);
      }
      events.clear();
      for (const [id, e] of found) events.set(id, e);
      return [...found.values()].map((e) => toEvent(e, inHome.has(e.id))).filter((e) => e.day);
    },

    async reminders(homeId, ids) {
      const lists = await Calendar.getCalendars(Calendar.EntityTypes.REMINDER);
      const home = lists.find((c) => c.id === homeId);
      const found = new Map<string, Calendar.ExpoCalendarReminder>();
      for (const r of home ? await home.listReminders(null, null) : []) if (r.id) found.set(r.id, r);
      const inHome = new Set(found.keys());
      const lost = new Set<string>();
      for (const id of ids) {
        if (found.has(id)) continue;
        try {
          found.set(id, await Calendar.ExpoCalendarReminder.get(id));
        } catch (error) {
          if (!isMissing(error)) throw error;
          lost.add(id);
        }
      }
      // Moved to another list and given a new id, perhaps.
      if (lost.size) for (const list of lists) for (const r of list.id === homeId ? [] : await list.listReminders(null, null)) if (r.id && r.url?.startsWith('os://')) found.set(r.id, r);
      reminders.clear();
      for (const [id, r] of found) reminders.set(id, r);
      return [...found.values()].map((r) => toReminder(r, inHome.has(r.id!)));
    },

    async createEvent(homeId, item) {
      const home = await Calendar.ExpoCalendar.get(homeId);
      const end = new Date(midnight(item.day));
      end.setHours(23, 59, 0, 0);
      const made = await home.createEvent({ title: item.title, notes: item.notes, url: item.marker ?? undefined, startDate: midnight(item.day), endDate: end.toISOString(), allDay: true });
      events.set(made.id, made);
      return made.id;
    },

    async createBlock(homeId, item) {
      const home = await Calendar.ExpoCalendar.get(homeId);
      const made = await home.createEvent({ title: item.title, notes: item.notes, url: item.marker, startDate: item.start, endDate: item.end });
      events.set(made.id, made);
      return made.id;
    },

    async updateEvent(id, change) {
      const e = known(events, id);
      let dates: { startDate?: string; endDate?: string } = {};
      const was = dayOf(e.startDate);
      const until = dayOf(e.endDate);
      if (change.day && was && until) {
        // By whole days, so a time and length the user gave it stay.
        const days = Math.round((Date.parse(midnight(until)) - Date.parse(midnight(was))) / 86_400_000);
        dates = { startDate: movedTo(e.startDate, change.day), endDate: movedTo(e.endDate, addDays(change.day, days)) };
      }
      await e.update({ ...(change.marker === undefined ? null : { url: change.marker as string }), ...(change.title === undefined ? null : { title: change.title }), ...(change.notes === undefined ? null : { notes: change.notes }), ...dates });
    },

    async createReminder(homeId, item) {
      const home = (await Calendar.getCalendars(Calendar.EntityTypes.REMINDER)).find((c) => c.id === homeId);
      if (!home) throw new Error('The OS list is gone');
      const made = await home.createReminder({ title: item.title, url: item.marker ?? undefined, completed: item.done, ...(item.due ? { dueDate: midnight(item.due), allDay: true } : null) });
      reminders.set(made.id!, made);
      return made.id!;
    },

    async updateReminder(id, change) {
      const r = known(reminders, id);
      // Without `allDay` the reminder would be due at midnight. Its type leaves the field out, but EventKit's side reads it.
      const at = r.dueDate ? new Date(r.dueDate) : null;
      const timed = at !== null && at.getHours() + at.getMinutes() > 0;
      const due = !change.due ? null : timed ? { dueDate: movedTo(at, change.due), allDay: false } : { dueDate: midnight(change.due), allDay: true };
      await r.update({ ...(change.marker === undefined ? null : { url: change.marker as string }), ...(change.title === undefined ? null : { title: change.title }), ...(change.done === undefined ? null : { completed: change.done }), ...due } as Parameters<typeof r.update>[0]);
    },

    async remove(source, id) {
      await (source === 'calendar' ? known(events, id) : known(reminders, id)).delete();
    },
  };
}

/**
 * The iPhone's calendars and Reminders, through EventKit. What it reads is never sent anywhere: it
 * goes to the model on this phone, like everything else a brief reads. `sync` is the only part
 * that writes, and only once the user has turned it on.
 */
export const phoneData: PhoneData = {
  supports: (source: PhoneSource) => Platform.OS === 'ios' && (source === 'calendar' || source === 'reminders'),

  async access(source) {
    return toAccess(source === 'calendar' ? await Calendar.getCalendarPermissions() : await Calendar.getRemindersPermissions());
  },

  async requestAccess(source) {
    return toAccess(source === 'calendar' ? await Calendar.requestCalendarPermissions() : await Calendar.requestRemindersPermissions());
  },

  async events(start, end) {
    // Birthdays come from Contacts and aren't plans.
    const calendars = (await Calendar.getCalendars(Calendar.EntityTypes.EVENT)).filter((c) => c.type !== Calendar.CalendarType.BIRTHDAYS);
    if (!calendars.length) return [];
    const names = new Map(calendars.map((c) => [c.id, c.title]));
    const events = (await Calendar.listEvents(calendars.map((c) => c.id), start, end))
      .filter((e) => e.status !== Calendar.EventStatus.CANCELED)
      .sort((a, b) => (Date.parse(String(iso(a.startDate))) || 0) - (Date.parse(String(iso(b.startDate))) || 0))
      .slice(0, EVENTS_READ);
    return Promise.all(events.map(async (e): Promise<PhoneEvent> => {
      const attendees = await e.getAttendees().catch(() => []);
      return {
        title: e.title ?? '',
        start: iso(e.startDate) ?? '',
        end: iso(e.endDate) ?? '',
        allDay: Boolean(e.allDay),
        calendar: names.get(e.calendarId) ?? '',
        location: e.location ?? '',
        // Names only, as for Google Calendar: rooms and you aren't attendees.
        attendees: attendees
          .filter((a) => !a.isCurrentUser && a.type !== Calendar.AttendeeType.ROOM && a.type !== Calendar.AttendeeType.RESOURCE)
          .map((a) => a.name || (a.email ?? '').split('@')[0] || '')
          .filter(Boolean),
        url: e.url ?? null,
      };
    }));
  },

  async reminders() {
    const lists = await Calendar.getCalendars(Calendar.EntityTypes.REMINDER);
    const perList = await Promise.all(lists.map(async (list) => {
      const open = await list.listReminders(null, null, Calendar.ReminderStatus.INCOMPLETE);
      return open.map((r): PhoneReminder => ({
        title: r.title ?? '',
        due: iso(r.dueDate),
        allDay: Boolean(r.allDay),
        list: list.title ?? '',
        notes: r.notes ?? '',
        url: r.url ?? null,
      }));
    }));
    return perList.flat();
  },

  ...(Platform.OS === 'ios' ? { sync: appleItems() } : null),
};
