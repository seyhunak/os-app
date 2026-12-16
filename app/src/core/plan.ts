import { addDays, localDay } from './goals';

/** Few enough that each one gets done. */
export const PLANNED = 3;
/** Blocks are only put in this part of the day. */
const FROM_HOUR = 9;
const TO_HOUR = 21;
const QUARTER = 15 * 60_000;

/** What a block is for: a signal from the brief, as the page shows it. */
export interface PlanItem {
  title: string;
  notes: string;
  minutes: number;
}

export interface Block extends PlanItem {
  start: Date;
  end: Date;
}

export interface Busy {
  start: string;
  end: string;
}

/** A signal as a block: an hour for a critical one, half an hour for the rest. */
export const planItem = (s: { headline: string; action: string | null; goal: string | null; level: string | null }): PlanItem => ({
  title: s.headline,
  notes: [s.action, s.goal ? `Goal: ${s.goal}` : null].filter(Boolean).join('\n\n'),
  minutes: s.level === 'critical' ? 60 : 30,
});

const atHour = (day: string, hour: number) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, hour);
};

/** Puts each item, in order, in the first free time that's long enough. One that fits nowhere is left out. */
export function place(items: PlanItem[], busy: Busy[], from: Date, to: Date): Block[] {
  const taken = busy.map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) })).filter((b) => b.end > b.start);
  const blocks: Block[] = [];
  for (const item of items) {
    const length = item.minutes * 60_000;
    let at = Math.ceil(from.getTime() / QUARTER) * QUARTER;
    for (;;) {
      const clash = taken.filter((t) => t.start < at + length && t.end > at);
      if (!clash.length) break;
      at = Math.ceil(Math.max(...clash.map((t) => t.end)) / QUARTER) * QUARTER;
    }
    if (at + length > to.getTime()) continue;
    taken.push({ start: at, end: at + length });
    blocks.push({ ...item, start: new Date(at), end: new Date(at + length) });
  }
  return blocks;
}

/** The part of `day` that can still be planned, or null once it's over. */
export function planWindow(day: string, now: Date): { day: string; from: Date; to: Date } | null {
  const from = new Date(Math.max(atHour(day, FROM_HOUR).getTime(), now.getTime()));
  const to = atHour(day, TO_HOUR);
  return from < to ? { day, from, to } : null;
}

/** The days to try, in order: today, then tomorrow. A night brief is about tomorrow already. */
export const planDays = (kind: string, now: Date): string[] => {
  const today = localDay(now);
  return kind === 'night' ? [addDays(today, now.getHours() < 5 ? 0 : 1)] : [today, addDays(today, 1)];
};
