/**
 * Commitments: someone outside who expects something from a goal by a day. A goal nobody is
 * waiting for slips; one with a demo booked on Friday gets done by Friday. OS suggests one and
 * drafts the message, and the user sends it from their own apps: OS never sends anything.
 */

export const WHO_LIMIT = 60;
export const WHAT_LIMIT = 120;

export interface Commitment {
  /** Who is expecting it, in the user's words, such as "Ana" or "the Thursday meetup". */
  who: string;
  /** What they'll get, written to follow "I'd like to", such as "show you a working demo". */
  what: string;
  /** The day it's due, local YYYY-MM-DD. */
  by: string;
  /** When the user said they sent it, or null while it's only drafted. */
  sentAt: string | null;
}

const TEMPLATES: Array<[RegExp, string]> = [
  [/\b(learn|study|studying|read|reading|course|language|spanish|german|french|japanese|practi[cs]e)\b/i, "teach you what I've learned, in a 20-minute session"],
  [/\b(write|writing|draft|essay|article|post|book|chapter)\b/i, 'show you the draft'],
  [/\b(build|ship|launch|code|app|beta|release|design|prototype|mvp|feature|product)\b/i, 'show you a working demo'],
  [/\b(run|running|gym|fit|fitness|train|training|weight|marathon|10k|5k|swim|cycle|workout)\b/i, 'train together'],
  [/\b(meet|meeting|friends?|network|networking|social|people|dinner|community)\b/i, 'have you over for dinner'],
];
const FALLBACK = 'show you my progress';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Its own date helpers, the same as goals', so goals can import this file without a cycle.
const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 12);
};
const addDays = (day: string, n: number) => {
  const d = parse(day);
  d.setDate(d.getDate() + n);
  return localDay(d);
};
/** A day as "Fri 19 Dec", the same on every phone. */
export const shortDay = (day: string) => {
  const d = parse(day);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

/** Whole days from today to `by`: 0 on the day, negative once it has passed. */
export const daysLeft = (by: string, now: Date) => Math.round((parse(by).getTime() - parse(localDay(now)).getTime()) / 86_400_000);

/** This Friday, or next Friday once this one has passed. */
export const nextFriday = (now: Date) => {
  const today = localDay(now);
  const ahead = (5 - parse(today).getDay() + 7) % 7;
  return addDays(today, ahead);
};

/** A commitment that would make this goal necessary, from its wording. Who is left to the user. */
export function suggestCommitment(goal: string, now: Date): { what: string; by: string } {
  const what = TEMPLATES.find(([re]) => re.test(goal))?.[1] ?? FALLBACK;
  return { what, by: nextFriday(now) };
}

/** The message the user sends from their own apps. */
export const draftMessage = (c: Pick<Commitment, 'who' | 'what' | 'by'>) =>
  `Hi ${c.who.trim()} — I'd like to ${c.what.trim()} on ${shortDay(c.by)}. Does that work for you?`;

/** The email's subject: the one thing the person has to answer. */
export const draftSubject = (c: Pick<Commitment, 'by'>) => `Does ${shortDay(c.by)} work?`;

/** The promise as it's shown, about the person: "Show Ana a working demo", or "Train together · Ana". */
export function promise(what: string, who: string): string {
  const text = /\byou\b/i.test(what) ? what.replace(/\byou\b/i, () => who) : `${what} · ${who}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** How far off it is, in words: "3 days left", "due today", "2 days overdue". */
export function dueIn(by: string, now: Date): string {
  const n = daysLeft(by, now);
  if (n === 0) return 'due today';
  if (n > 0) return `${n} ${n === 1 ? 'day' : 'days'} left`;
  return `${-n} ${n === -1 ? 'day' : 'days'} overdue`;
}

/** A goal's commitment as the brief reads it, after the goal's own words. */
export function commitmentLine(c: Commitment | null, now: Date): string {
  if (!c) return 'no one is expecting this yet';
  const base = `${c.what} — to ${c.who}, by ${shortDay(c.by)}`;
  return c.sentAt ? `committed: ${base}, ${dueIn(c.by, now)}` : `commitment drafted, not sent: ${base}`;
}
