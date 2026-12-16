/**
 * Goals built on necessity: the person you want to become, someone outside who expects something by
 * a day, and what must be delivered by then. The question is never "am I ready?" but "what must I
 * deliver by the deadline?".
 */

import { commitmentLine, promise, shortDay, type Commitment } from './commit';

/** Few enough open at once that each one can be kept. */
export const MAX_OPEN = 5;
export const MAX_DELIVERABLES = 7;
/** The longest "become" and the longest deliverable. */
export const TEXT_LIMIT = 120;
/** The most saved goals kept, so the list stays a short menu. */
export const MAX_SAVED = 10;

export interface Deliverable {
  id: number;
  /** Marks its reminder in Apple Reminders, so OS knows it as its own. */
  uid: string;
  goalId: number;
  text: string;
  /** Its own day, local YYYY-MM-DD, or null when it's due on the deadline. */
  due: string | null;
  doneAt: string | null;
  /** Its reminder was removed in Apple Reminders. Kept, so it can come back. */
  hidden: boolean;
}

export interface Goal {
  id: number;
  /** Marks its event in Apple Calendar, so OS knows it as its own. */
  uid: string;
  /** Who you want to become, or an older goal in its own words. */
  text: string;
  /** Who outside expects something, what, and by when, or null while no one does. */
  commitment: Commitment | null;
  /** The day it had in Apple's apps when it was added there, until someone expects it and it has a deadline. */
  day: string | null;
  deliverables: Deliverable[];
  /** When the person got it, or null while the goal is open. */
  deliveredAt: string | null;
  /** An unfinished goal from weeks ago, kept but not open. */
  shelved: boolean;
  createdAt: string;
  /** The deadline was moved in Apple Calendar after the person was told, so they need telling again. */
  movedInCalendar: boolean;
  /** Whether its event was removed in Apple Calendar. */
  event: 'ok' | 'removed';
  /** Whether its reminder was removed in Apple Reminders. */
  reminder: 'ok' | 'removed';
}

/** The day a goal is due, as far as it has one. */
export const dueDay = (g: Goal): string | null => g.commitment?.by ?? g.day;

// ——— Dates, in local time ————————————————————————————————————————————

const pad = (n: number) => String(n).padStart(2, '0');
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 12);
};
export const addDays = (day: string, n: number) => {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return localDay(d);
};
/** A real calendar day written as YYYY-MM-DD. */
export const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && localDay(parseDay(day)) === day;
/** The Monday of `now`'s week, which weekly goals were filed under. */
export const weekStartOf = (now: Date) => {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDay(d);
};

// ——— What others read ————————————————————————————————————————————————

const left = (g: Goal) => g.deliverables.filter((d) => !d.hidden && !d.doneAt);

/** One goal as the brief reads it: who expects it, by when, and what's still to deliver. */
export function goalLine(g: Goal, now: Date): string {
  const open = left(g);
  const still = g.commitment && open.length ? `; still to deliver: ${open.map((d) => d.text).join(', ')}` : '';
  return `- ${g.text} (${commitmentLine(g.commitment, now)}${still})`;
}

export const goalsForBrief = (goals: Goal[], now: Date) => goals.filter((g) => !g.deliveredAt && !g.shelved).map((g) => goalLine(g, now)).join('\n');

/** A goal as plain text, for Apple Notes or anywhere else the share sheet goes. */
export function noteText(g: Goal): string {
  const c = g.commitment;
  const shown = g.deliverables.filter((d) => !d.hidden);
  return [
    g.text,
    c ? `${promise(c.what, c.who)}, by ${shortDay(c.by)} ${c.by.slice(0, 4)}` : null,
    ...(shown.length ? ['', 'What must I deliver by the deadline?', ...shown.map((d) => `[${d.doneAt ? 'x' : ' '}] ${d.text}${d.due ? `, by ${shortDay(d.due)}` : ''}`)] : []),
  ].filter((l) => l !== null).join('\n');
}

// ——— Reminders ————————————————————————————————————————————————————————

export interface GoalReminder {
  id: string;
  at: Date;
  title: string;
  body: string;
  /** The goal it can mark delivered, when that's what it's about. */
  delivers?: number;
}

const at = (day: string, hour: number) => {
  const d = parseDay(day);
  d.setHours(hour, 0, 0, 0);
  return d;
};

/**
 * Notifications on this phone: the evening before a deadline, with what's still to deliver, and
 * each morning while the person hasn't been told.
 */
export function goalReminders(open: Goal[], now: Date): GoalReminder[] {
  const out: GoalReminder[] = [];
  for (const g of open) {
    const c = g.commitment;
    if (!c || g.deliveredAt || g.shelved) continue;
    if (c.sentAt) {
      // The evening before, so there's still tonight and the morning to get it ready.
      const eve = at(addDays(c.by, -1), 18);
      const still = left(g);
      if (eve > now) {
        out.push({
          id: `commit-eve-${g.id}-${c.by}`,
          at: eve,
          title: `Tomorrow: ${promise(c.what, c.who)}`,
          body: still.length ? `Still to deliver: ${still.map((d) => d.text).join(' · ')}` : `${c.who} is expecting it on ${shortDay(c.by)}.`,
          delivers: g.id,
        });
      }
    } else if (c.by >= localDay(now)) {
      // A draft nobody has seen changes nothing, so nudge each morning until it's sent.
      const morning = at(localDay(now), 9);
      if (morning <= now) morning.setDate(morning.getDate() + 1);
      out.push({ id: `commit-send-${g.id}`, at: morning, title: `Send it: ${promise(c.what, c.who)}`, body: `${c.who} doesn't know yet. Until they do, "${g.text}" can slip.` });
    }
  }
  return out;
}

/**
 * Turns goals from before the Goals tab into saved goals: an OKR becomes its objective, and pasted
 * notes become one goal per line. Key results, bullets and blank lines are dropped.
 */
export function savedFromOldGoals(goals: string[]): string[] {
  const out: string[] = [];
  for (const goal of goals) {
    const lines = goal.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean);
    const objective = lines.find((l) => /^(?:O|Objective)\s*\d*\s*[:.)-]/i.test(l));
    const picked = objective ? [objective] : lines.filter((l) => !/^(?:KR|Key result)\s*\d*\s*[:.)-]/i.test(l));
    for (const line of picked) out.push(line.replace(/^(?:O|Objective)\s*\d*\s*[:.)-]\s*/i, '').slice(0, TEXT_LIMIT).trim());
  }
  return [...new Map(out.filter(Boolean).map((w) => [w.toLowerCase(), w])).values()];
}
