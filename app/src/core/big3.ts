/**
 * The Weekly Big 3: up to three things you want done this week, one line each, ticked off when
 * they're done. Briefs rank your day against the ones still open.
 */

import { commitmentLine, shortDay, type Commitment } from './commit';

export const MAX_GOALS = 3;
export const GOAL_LIMIT = 120;
/** The most saved goals kept, so the list stays a short menu. */
export const MAX_SAVED = 10;

export interface Goal {
  id: number;
  /** The Monday the week starts on, in local time, as YYYY-MM-DD. */
  weekStart: string;
  /** 0, 1 or 2: the order you wrote them in. */
  position: number;
  text: string;
  /** When it was ticked off, or null while it's open. */
  doneAt: string | null;
  createdAt: string;
  /** Who outside expects something from it, and by when, or null while no one does. */
  commitment: Commitment | null;
}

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
/** The Monday of `now`'s week. */
export const weekStartOf = (now: Date) => {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDay(d);
};

/** Collapses spaces and drops empty lines and repeats, keeping at most three. */
export function cleanGoals(texts: string[]): string[] {
  const seen = new Set<string>();
  return texts.map((t) => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : '')).filter((t) => {
    if (!t || seen.has(t.toLowerCase())) return false;
    seen.add(t.toLowerCase());
    return true;
  });
}

/** This week's Big 3 as the brief's goals: one per line, finished ones marked done, open ones with their commitment. */
export const goalsForBrief = (goals: Goal[], now: Date) =>
  goals.map((g) => `- ${g.text} (${g.doneAt ? 'done' : commitmentLine(g.commitment, now)})`).join('\n');

// ——— Reminders ————————————————————————————————————————————————————————

export interface GoalReminder {
  id: string;
  at: Date;
  title: string;
  body: string;
}

const at = (day: string, hour: number, minute = 0) => {
  const d = parseDay(day);
  d.setHours(hour, minute, 0, 0);
  return d;
};

/**
 * Reminders, local only: on Friday afternoon, what's still open this week; once you've set a
 * Big 3 before, a nudge on Monday morning to set the next one; the evening before a commitment
 * is due; and each morning while a drafted commitment hasn't been sent.
 */
export function goalReminders(current: Goal[], now: Date, used = current.length > 0): GoalReminder[] {
  const out: GoalReminder[] = [];
  const week = weekStartOf(now);
  const open = current.filter((g) => !g.doneAt);
  const friday = at(addDays(week, 4), 16);
  if (open.length && friday > now) {
    out.push({
      id: `goals-friday-${week}`,
      at: friday,
      title: `${open.length} of ${current.length} still open`,
      body: open.map((g) => g.text).join(' · '),
    });
  }
  if (used) {
    const monday = addDays(week, 7);
    out.push({ id: `goals-monday-${monday}`, at: at(monday, 9), title: 'Set this week\'s Big 3', body: 'Three things you want done this week. Thirty seconds.' });
  }
  for (const g of open) {
    const c = g.commitment;
    if (!c) continue;
    if (c.sentAt) {
      // The evening before, so there's still tonight and the morning to get it ready.
      const eve = at(addDays(c.by, -1), 18);
      if (eve > now) out.push({ id: `commit-eve-${g.id}-${c.by}`, at: eve, title: `Tomorrow: ${c.what}`, body: `${c.who} is expecting it on ${shortDay(c.by)}. ${g.text}` });
    } else {
      // A draft nobody has seen changes nothing, so nudge each morning until it's sent.
      const morning = at(localDay(now), 9);
      if (morning <= now) morning.setDate(morning.getDate() + 1);
      out.push({ id: `commit-send-${g.id}`, at: morning, title: `Send it: ${c.what}`, body: `${c.who} doesn't know yet. Until they do, "${g.text}" can slip.` });
    }
  }
  return out;
}

/**
 * Turns goals from before the Big 3 into saved goals: an OKR becomes its objective, and pasted
 * notes become one goal per line. Key results, bullets and blank lines are dropped.
 */
export function savedFromOldGoals(goals: string[]): string[] {
  const out: string[] = [];
  for (const goal of goals) {
    const lines = goal.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean);
    const objective = lines.find((l) => /^(?:O|Objective)\s*\d*\s*[:.)-]/i.test(l));
    const picked = objective ? [objective] : lines.filter((l) => !/^(?:KR|Key result)\s*\d*\s*[:.)-]/i.test(l));
    for (const line of picked) out.push(line.replace(/^(?:O|Objective)\s*\d*\s*[:.)-]\s*/i, '').slice(0, GOAL_LIMIT).trim());
  }
  return [...new Map(out.filter(Boolean).map((w) => [w.toLowerCase(), w])).values()];
}
