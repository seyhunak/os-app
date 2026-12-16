import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ComposioGateway } from '../src/core/composio';
import { createOs } from '../src/core/os';
import type { PhoneEvent } from '../src/core/phone';
import { place, planDays, planItem, planWindow, type PlanItem } from '../src/core/plan';
import { FakeApple } from './fakeApple';
import { memoryStore } from './helpers';

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);
const busy = (start: Date, end: Date) => ({ start: start.toISOString(), end: end.toISOString() });
const item = (title: string, minutes = 30): PlanItem => ({ title, notes: '', minutes });
const hm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
const times = (blocks: Array<{ title: string; start: Date; end: Date }>) => blocks.map((b) => `${b.title} ${hm(b.start)}-${hm(b.end)}`);

describe('placing blocks', () => {
  it('fills free time in order, on the quarter hour', () => {
    assert.deepEqual(times(place([item('A', 60), item('B')], [busy(at(16, 13), at(16, 14, 10))], at(16, 12, 7), at(16, 21))), ['A 14:15-15:15', 'B 12:15-12:45']);
  });

  it('steps over meetings that overlap, and leaves out what does not fit', () => {
    const meetings = [busy(at(16, 19), at(16, 20)), busy(at(16, 19, 30), at(16, 20, 15))];
    assert.deepEqual(times(place([item('A', 60), item('B'), item('C')], meetings, at(16, 19), at(16, 21))), ['B 20:15-20:45']);
  });

  it('gives a critical signal an hour, and keeps why in the notes', () => {
    assert.deepEqual(planItem({ headline: 'Reply to Ana', action: 'She waits', goal: 'Ship', level: 'critical' }), { title: 'Reply to Ana', notes: 'She waits\n\nGoal: Ship', minutes: 60 });
    assert.equal(planItem({ headline: 'x', action: null, goal: null, level: 'supporting' }).minutes, 30);
  });

  it('plans today, then tomorrow, and a night brief for the day ahead', () => {
    assert.deepEqual(planDays('morning', at(16, 10)), ['2026-12-16', '2026-12-17']);
    assert.deepEqual(planDays('night', at(16, 22)), ['2026-12-17']);
    assert.deepEqual(planDays('night', at(17, 1)), ['2026-12-17']);
    assert.equal(planWindow('2026-12-16', at(16, 21)), null);
  });
});

function setup(now = at(16, 12), events: Array<Partial<PhoneEvent>> = []) {
  const apple = new FakeApple();
  const clock = { now };
  // Like EventKit: what OS added is read back too.
  apple.phone.events = async (from, to) => [
    ...events.map((e) => ({ title: 'Meeting', start: '', end: '', allDay: false, calendar: 'Work', location: '', attendees: [], url: null, ...e })),
    ...[...apple.events_.values()].filter((e) => e.start).map((e) => ({ title: e.title, start: e.start!, end: new Date(Date.parse(e.start!) + 1_800_000).toISOString(), allDay: false, calendar: 'OS', location: '', attendees: [], url: e.marker })),
  ].filter((e) => Date.parse(e.end) > from.getTime() && Date.parse(e.start) < to.getTime());
  const os = createOs({ store: memoryStore(), createGateway: () => ({}) as ComposioGateway, phone: apple.phone, now: () => clock.now });
  return { apple, os, clock, blocks: () => [...apple.events_.values()].filter((e) => e.marker?.startsWith('os://plan/')) };
}
const THREE = [item('A', 60), item('B'), item('C')];

describe('planning the day in Apple Calendar', () => {
  it('works with goal sync off, and takes the first three', async () => {
    const { os, blocks } = setup();
    const plan = await os.planDay('morning', [...THREE, item('D')]);
    assert.deepEqual([plan.day, times(plan.blocks), plan.left], ['2026-12-16', ['A 12:00-13:00', 'B 13:00-13:30', 'C 13:30-14:00'], 0]);
    assert.deepEqual(blocks().map((b) => [b.title, b.marker]), [['A', 'os://plan/2026-12-16'], ['B', 'os://plan/2026-12-16'], ['C', 'os://plan/2026-12-16']]);
  });

  it('ignores all-day events, and goes to tomorrow when today is full', async () => {
    const { os } = setup(at(16, 12), [{ ...busy(at(16, 0), at(16, 23, 59)), allDay: true }, busy(at(16, 12), at(16, 20, 45))]);
    const plan = await os.planDay('evening', THREE);
    assert.deepEqual([plan.day, hm(plan.blocks[0]!.start)], ['2026-12-17', '9:00']);
  });

  it('replaces what has not started, and keeps what has', async () => {
    const { os, clock, blocks } = setup();
    await os.planDay('morning', [item('A'), item('B')]);
    clock.now = at(16, 12, 10);
    const plan = await os.planDay('morning', [item('B'), item('C')]);
    assert.deepEqual(times(plan.blocks), ['B 12:30-13:00', 'C 13:00-13:30']);
    assert.deepEqual(blocks().map((b) => b.title), ['A', 'B', 'C']);
  });

  it('never becomes a goal, and goes when OS removes what it added', async () => {
    const { os, apple, blocks } = setup();
    await os.planDay('morning', THREE);
    apple.addEvent('Dinner', '2026-12-16', { marker: 'https://example.com' });
    await os.setAppleSync(true);
    await os.syncApple();
    assert.equal((await os.goals()).open.length, 0);
    assert.equal(blocks().length, 3);
    await os.setAppleSync(false, true);
    assert.deepEqual([...apple.events_.values()].map((e) => e.title), ['Dinner']);
  });

  it('is erased with everything else, even if goals were never synced', async () => {
    const { os, apple } = setup();
    await os.planDay('morning', THREE);
    await os.eraseEverything();
    assert.equal(apple.events_.size, 0);
  });

  it('says what is in the way', async () => {
    const { os, apple } = setup();
    await assert.rejects(os.planDay('morning', []), /no signals/);
    apple.canCreate = false;
    await assert.rejects(os.planDay('morning', THREE), /needs iCloud/);
    apple.access.calendar = 'denied';
    await assert.rejects(os.planDay('morning', THREE), /isn't allowed to use Calendar/);
  });
});
