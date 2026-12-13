import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Goal as WeekGoal } from '../src/core/big3';
import type { PlanBlock, Priority } from '../src/parseBrief';
import { bigThree, commitmentStrip, dayWindow, signalNoiseBySource } from '../src/todayLayout';

const WED = new Date(2026, 10, 25, 12, 0);
const week = (text: string, over: Partial<WeekGoal> = {}): WeekGoal => ({ id: 1, weekStart: '2026-11-23', position: 0, text, doneAt: null, createdAt: '', commitment: null, ...over });
const block = (start: string, end: string | null): PlanBlock => ({ start, end, energy: null, task: start, why: null, goal: null });
const signal = (source: string | null): Priority => ({ source, goal: null, unaligned: false, headline: 'x', action: null, score: 70, level: null, when: null });

describe('the day plan', () => {
  it('runs from 07:00 to 23:00', () => {
    const blocks = [block('06:00', '07:00'), block('07:00', '09:00'), block('21:30', '23:00'), block('22:30', '00:00'), block('23:00', '00:00')];
    assert.deepEqual(dayWindow(blocks).map((b) => `${b.start}-${b.end}`), ['07:00-09:00', '21:30-23:00', '22:30-23:00']);
  });
});

describe('the commitments strip', () => {
  it('lists who is waiting soonest first, then drafts, then goals no one expects', () => {
    const strip = commitmentStrip([
      week('Ship the beta', { commitment: { who: 'Ana', what: 'demo', by: '2026-11-27', sentAt: 'x' } }),
      week('Run 3x', { commitment: { who: 'Sam', what: 'train', by: '2026-11-26', sentAt: 'x' } }),
      week('Write', { commitment: { who: 'Jo', what: 'draft', by: '2026-11-28', sentAt: null } }),
      week('Taxes'),
      week('Done one', { doneAt: 'x' }),
    ], WED)!;
    assert.deepEqual(strip.made.map((e) => [e.commitment.who, e.days]), [['Sam', 1], ['Ana', 2]]);
    assert.deepEqual(strip.drafted.map((e) => e.commitment.who), ['Jo']);
    assert.deepEqual(strip.none, ['Taxes']);
  });

  it('is hidden with no open goals', () => {
    assert.equal(commitmentStrip([], WED), null);
    assert.equal(commitmentStrip([week('x', { doneAt: 'y' })], WED), null);
  });
});

describe('the Big 3 card', () => {
  it("joins each goal to the brief's read on it, even when the model shortens it", () => {
    const rows = bigThree(
      [week('Secure a job offer from a German employer by May 2027'), week('Run 3x', { doneAt: 'x' })],
      [{ goal: 'Secure a job offer from a German employer', status: 'at-risk', evidence: 'e', action: 'Make it necessary: …' }],
    );
    assert.deepEqual(rows.map((r) => [r.done, r.status, r.action]), [[false, 'at-risk', 'Make it necessary: …'], [true, null, null]]);
  });

  it("falls back to the brief's goals when this week has none", () => {
    assert.deepEqual(bigThree([], [{ goal: 'A', status: 'on-track', evidence: null, action: null }]).map((r) => r.text), ['A']);
  });
});

describe('signal vs noise', () => {
  it('counts per tool, keeping tools with nothing and skipping Goals', () => {
    const split = signalNoiseBySource(
      [signal('Gmail'), signal('<gmail>'), signal('[Goals]'), signal(null), signal('Slack')],
      [{ item: 'n', source: 'Gmail', reason: null, score: 10 }, { item: 'n', source: 'Hacker News', reason: null, score: 5 }],
      ['Gmail', 'Hacker News', 'Google Calendar'],
    );
    assert.deepEqual(split.map((s) => [s.source, s.signals, s.noise]), [['Gmail', 2, 1], ['Hacker News', 0, 1], ['Google Calendar', 0, 0], ['Slack', 1, 0]]);
  });
});
