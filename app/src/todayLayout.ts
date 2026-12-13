/**
 * What the Today page shows, worked out apart from how it's drawn: who is expecting what, how the
 * Big 3 stand, signal against noise per tool, and the day plan's 07:00–23:00 window.
 */

import type { Goal as WeekGoal } from './core/big3';
import { daysLeft, type Commitment } from './core/commit';
import type { Goal as GoalHealth, GoalStatus, NoiseItem, PlanBlock, Priority } from './parseBrief';

export const DAY_START = '07:00';
export const DAY_END = '23:00';

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * The day plan from 07:00 to 23:00: blocks starting outside it are left out, and one running past
 * 23:00, or to midnight, ends at 23:00.
 */
export function dayWindow(blocks: PlanBlock[]): PlanBlock[] {
  const start = toMinutes(DAY_START);
  const end = toMinutes(DAY_END);
  return blocks
    .filter((b) => {
      const at = toMinutes(b.start);
      return at >= start && at < end;
    })
    .map((b) => (b.end && (toMinutes(b.end) > end || toMinutes(b.end) <= toMinutes(b.start)) ? { ...b, end: DAY_END } : b));
}

// ——— Commitments ——————————————————————————————————————————————————————

export interface Expecting {
  goal: string;
  commitment: Commitment;
  /** Days to go: 0 on the day, negative once it has passed. */
  days: number;
}

export interface CommitmentStrip {
  /** Sent, so someone is waiting: soonest first. */
  made: Expecting[];
  /** Written but not sent yet: soonest first. */
  drafted: Expecting[];
  /** Open goals no one is expecting yet. */
  none: string[];
}

/** This week's open goals by who is expecting them. Null when there's nothing to show. */
export function commitmentStrip(goals: WeekGoal[], now: Date): CommitmentStrip | null {
  const open = goals.filter((g) => !g.doneAt);
  if (!open.length) return null;
  const withC = open
    .filter((g) => g.commitment)
    .map((g) => ({ goal: g.text, commitment: g.commitment!, days: daysLeft(g.commitment!.by, now) }))
    .sort((a, b) => a.days - b.days);
  return {
    made: withC.filter((e) => e.commitment.sentAt),
    drafted: withC.filter((e) => !e.commitment.sentAt),
    none: open.filter((g) => !g.commitment).map((g) => g.text),
  };
}

// ——— The Big 3 ————————————————————————————————————————————————————————

export interface BigThreeRow {
  text: string;
  done: boolean;
  /** The brief's read on it, when the brief named it. */
  status: GoalStatus;
  evidence: string | null;
  action: string | null;
}

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * This week's goals, ticked or not, each with what the brief's Goal Progress said about it. The
 * model names a goal by its wording, but may shorten it, so a match is either one containing the other.
 */
export function bigThree(goals: WeekGoal[], health: GoalHealth[]): BigThreeRow[] {
  if (!goals.length) return health.map((h) => ({ text: h.goal, done: false, status: h.status, evidence: h.evidence, action: h.action }));
  return goals.map((g) => {
    const mine = words(g.text);
    const h = health.find((x) => {
      const theirs = words(x.goal);
      return theirs && (theirs === mine || mine.includes(theirs) || theirs.includes(mine));
    });
    return { text: g.text, done: g.doneAt !== null, status: h?.status ?? null, evidence: h?.evidence ?? null, action: h?.action ?? null };
  });
}

// ——— Signal vs noise ——————————————————————————————————————————————————

export interface SourceSplit {
  source: string;
  signals: number;
  noise: number;
}

/**
 * Signals and noise counted per tool, in the order the tools were read. Every tool read appears,
 * even with nothing in it; an item from a tool not on the list is added after them.
 */
export function signalNoiseBySource(signals: Priority[], noise: NoiseItem[], tools: string[]): SourceSplit[] {
  const out = new Map<string, SourceSplit>();
  for (const t of tools) out.set(words(t), { source: t, signals: 0, noise: 0 });
  const add = (source: string | null, key: 'signals' | 'noise') => {
    // A slipping model may write the tool as <Gmail> or [gmail]: it's still Gmail.
    const k = source ? words(source) : '';
    if (!k || k === 'goals') return;
    if (!out.has(k)) out.set(k, { source: source!.replace(/[<>[\]]/g, '').trim(), signals: 0, noise: 0 });
    out.get(k)![key] += 1;
  };
  for (const s of signals) add(s.source, 'signals');
  for (const n of noise) add(n.source, 'noise');
  return [...out.values()];
}
