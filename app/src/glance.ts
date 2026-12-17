import { daysLeft, dueIn, promise, shortDay } from './core/commit';
import type { Brief } from './core/db';
import { addDays, localDay, type Goal } from './core/goals';
import { parseBrief } from './parseBrief';

/** What the Today widget shows at one moment. Plain strings, since a widget is handed only data. */
export interface WidgetFrame {
  /** The top signal, or what to do when there's none. */
  headline: string;
  /** Its tool and score, such as "Gmail · 92". */
  detail: string;
  /** The nearest promise, such as "Show Ana a working demo", or empty with no goal due. */
  promise: string;
  /** How far off it is, such as "3 days left". */
  due: string;
  late: boolean;
}

/**
 * What the Live Activity shows. It can't count the days itself, but iOS tells it once its content is
 * stale. That's set to midnight, so it carries the words for today and for tomorrow.
 */
export interface DeadlineFrame {
  promise: string;
  /** When it's due, such as "Due today", and the same from midnight on. */
  when: string;
  whenNext: string;
  /** The same in a word or two, for the Dynamic Island. */
  short: string;
  shortNext: string;
  delivered: boolean;
  done: number;
  total: number;
  /** The next thing to deliver, or empty when everything is ticked. */
  next: string;
}

/** How many days ahead the widget is told about, in case the app isn't opened. */
const DAYS_AHEAD = 7;
const OPEN_FOR_TODAY = "Open OS for today's brief.";

/** A brief is about the day it was written, and a night brief about the next day too. */
const coversDay = (brief: Brief, day: string) => {
  const written = localDay(new Date(brief.createdAt));
  return day === written || (brief.kind === 'night' && day === addDays(written, 1));
};

export function widgetFrame(brief: Brief | null, goals: Goal[], at: Date): WidgetFrame {
  const signal = (): Pick<WidgetFrame, 'headline' | 'detail'> => {
    if (!brief || !coversDay(brief, localDay(at))) return { headline: OPEN_FOR_TODAY, detail: '' };
    const top = parseBrief(brief.markdown, brief.sources.map((s) => s.name)).priorities[0];
    if (!top) return { headline: 'No signals today.', detail: '' };
    return { headline: top.headline, detail: [top.source, top.score].filter((v) => v !== null).join(' · ') };
  };
  const c = goals.find((g) => g.commitment && !g.deliveredAt)?.commitment;
  return {
    ...signal(),
    promise: c ? promise(c.what, c.who) : '',
    due: c ? dueIn(c.by, at) : '',
    late: c ? daysLeft(c.by, at) < 0 : false,
  };
}

/** The widget now and at each midnight of the week ahead, when "2 days left" and "today's brief" change. */
export function widgetTimeline(brief: Brief | null, goals: Goal[], now: Date): Array<{ date: Date; props: WidgetFrame }> {
  return Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => {
    const date = i === 0 ? now : new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    return { date, props: widgetFrame(brief, goals, date) };
  });
}

/** Opens the app on Goals. What a tap on the Live Activity does. */
export const GOALS_URL = 'os://goals';

/** The next midnight, when "Due tomorrow" stops being true. */
export const nextMidnight = (now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);

function dueWords(by: string, at: Date): { when: string; short: string } {
  const n = daysLeft(by, at);
  if (n === 0) return { when: 'Due today', short: 'today' };
  if (n === 1) return { when: 'Due tomorrow', short: 'tomorrow' };
  if (n === -1) return { when: 'Was due yesterday', short: 'late' };
  return n > 0 ? { when: `Due ${shortDay(by)}`, short: `${n} days` } : { when: `Was due ${shortDay(by)}`, short: 'late' };
}

export function deadlineFrame(goal: Goal, now: Date): DeadlineFrame | null {
  const c = goal.commitment;
  if (!c) return null;
  const items = goal.deliverables.filter((d) => !d.hidden);
  const open = items.filter((d) => !d.doneAt);
  const base = { promise: promise(c.what, c.who), delivered: Boolean(goal.deliveredAt), done: items.length - open.length, total: items.length };
  if (goal.deliveredAt) {
    const when = `Delivered to ${c.who}`;
    return { ...base, when, whenNext: when, short: 'done', shortNext: 'done', next: '' };
  }
  const today = dueWords(c.by, now);
  const tomorrow = dueWords(c.by, nextMidnight(now));
  return { ...base, when: today.when, whenNext: tomorrow.when, short: today.short, shortNext: tomorrow.short, next: open[0]?.text ?? '' };
}

/** iOS keeps a Live Activity for up to 8 hours, so it's only offered for a deadline today or tomorrow. */
export const canGoLive = (goal: Goal, now: Date) => {
  const n = goal.commitment ? daysLeft(goal.commitment.by, now) : -1;
  return !goal.deliveredAt && (n === 0 || n === 1);
};
