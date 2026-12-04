import { Platform } from 'react-native';
import * as Calendar from 'expo-calendar';
import type { PhoneAccess, PhoneData, PhoneEvent, PhoneReminder, PhoneSource } from './core/phone';

/** Enough for a week of meetings, without asking EventKit for every attendee of a crowded calendar. */
const EVENTS_READ = 60;

const iso = (value: string | Date | null | undefined): string | null => {
  if (!value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
};

const toAccess = (response: Calendar.PermissionResponse): PhoneAccess =>
  response.granted ? 'granted' : response.canAskAgain ? 'undetermined' : 'denied';

/**
 * The iPhone's calendars and Reminders, through EventKit. Read only, and never sent anywhere:
 * what it returns goes to the model on this phone, like everything else a brief reads.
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
      }));
    }));
    return perList.flat();
  },
};
