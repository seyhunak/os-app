import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ComposioGateway } from '../src/core/composio';
import { BriefService } from '../src/core/briefs';
import { createOs } from '../src/core/os';
import { FakeApple } from './fakeApple';
import { memorySecrets, memorySql, memoryStore } from './helpers';
import { Store } from '../src/core/db';

const WED = new Date(2026, 11, 16, 12, 0);
const SHIP = { text: 'Someone who ships in public', who: 'Ana', what: 'show you a working demo', by: '2026-12-18' };

/** A goal with two deliverables, synced once, with nothing left to write. */
async function synced(on = true) {
  const apple = new FakeApple();
  const store = memoryStore();
  const clock = { now: WED };
  const os = createOs({ store, createGateway: () => ({}) as ComposioGateway, phone: apple.phone, now: () => clock.now });
  const { id } = await os.saveGoal(SHIP);
  await os.addDeliverable(id, 'Record the walkthrough');
  await os.addDeliverable(id, 'Fix the login crash', '2026-12-17');
  if (on) {
    await os.setAppleSync(true);
    await os.syncApple();
  }
  apple.writes = [];
  const goal = () => store.getGoal(id)!;
  const d = (text: string) => goal().deliverables.find((x) => x.text === text)!;
  return { apple, store, os, id, goal, d, clock };
}

describe('what OS writes to Apple', () => {
  it('is nothing until sync is turned on', async () => {
    const { os, apple } = await synced(false);
    await os.syncApple();
    assert.equal(apple.events_.size + apple.reminders_.size + apple.homes.size, 0);
  });

  it('is an event for the deadline and a reminder for each deliverable, marked as its own', async () => {
    const { apple, goal, d } = await synced();
    const { id: _e, home: _h, ...event } = apple.event;
    assert.deepEqual(event, { marker: `os://goal/${goal().uid}`, title: 'Show Ana a working demo', notes: 'Someone who ships in public\n\nWhat must I deliver by the deadline?\n- Record the walkthrough\n- Fix the login crash', day: '2026-12-18' });
    const { id: _i, home: _r, ...walk } = apple.reminder('Record the walkthrough');
    assert.deepEqual(walk, { marker: `os://deliverable/${d('Record the walkthrough').uid}`, title: 'Record the walkthrough', due: '2026-12-18', done: false });
    assert.equal(apple.reminder('Fix the login crash').due, '2026-12-17');
  });

  it('is nothing when nothing changed', async () => {
    const { os, apple } = await synced();
    await os.syncApple();
    await os.syncApple();
    assert.deepEqual(apple.writes, []);
  });

  it('is only the goal while no one is expecting it', async () => {
    const { os, store, apple } = await synced();
    const g = store.addGoal({ text: 'Run', commitment: null }, WED);
    await os.addDeliverable(g.id, 'Buy shoes');
    await os.syncApple();
    assert.deepEqual([apple.events_.size, apple.work.length], [1, 2]);
  });

  it('follows edits, ticks and a moved deadline', async () => {
    const { os, apple, id, d } = await synced();
    await os.updateDeliverable(d('Fix the login crash').id, { text: 'Fix login', due: '2026-12-17' });
    await os.setDeliverableDone(d('Record the walkthrough').id, true);
    await os.saveGoal({ id, ...SHIP, by: '2026-12-21' });
    await os.syncApple();
    assert.equal(apple.event.day, '2026-12-21');
    assert.deepEqual([apple.reminder('Fix login').due, apple.reminder('Record the walkthrough').due, apple.reminder('Record the walkthrough').done], ['2026-12-17', '2026-12-21', true]);
    await os.setDeliverableDone(d('Record the walkthrough').id, false);
    await os.syncApple();
    assert.equal(apple.reminder('Record the walkthrough').done, false);
  });

  it('removes what it added when a deliverable or goal is deleted', async () => {
    const { os, apple, id, d } = await synced();
    await os.removeDeliverable(d('Fix the login crash').id);
    await os.syncApple();
    assert.deepEqual(apple.titles(), ['Record the walkthrough']);
    await os.deleteGoal(id);
    await os.syncApple();
    assert.deepEqual([apple.events_.size, apple.work.length], [0, 0]);
  });
});

describe('what comes back from Apple', () => {
  it('a tick, and taking it back', async () => {
    const { os, apple, d } = await synced();
    apple.reminder('Record the walkthrough').done = true;
    await os.syncApple();
    assert.equal(d('Record the walkthrough').doneAt, WED.toISOString());
    apple.reminder('Record the walkthrough').done = false;
    await os.syncApple();
    assert.equal(d('Record the walkthrough').doneAt, null);
    assert.deepEqual(apple.writes.filter((w) => w.includes('reminder')), []);
  });

  it('a new name and day, even after the deadline', async () => {
    const { os, apple, d } = await synced();
    Object.assign(apple.reminder('Fix the login crash'), { title: 'Fix  login ', due: '2026-12-20' });
    await os.syncApple();
    assert.equal(d('Fix login').due, '2026-12-20');
  });

  it('a day set to the deadline, or removed, means due on the deadline', async () => {
    const { os, apple, d } = await synced();
    apple.reminder('Fix the login crash').due = null;
    await os.syncApple();
    assert.equal(d('Fix the login crash').due, null);
    assert.equal(apple.reminder('Fix the login crash').due, '2026-12-18');
  });

  it('ignores an empty name and cuts a very long one', async () => {
    const { os, apple, goal } = await synced();
    apple.reminder('Fix the login crash').title = '  ';
    apple.reminder('Record the walkthrough').title = 'x'.repeat(300);
    await os.syncApple();
    assert.deepEqual(goal().deliverables.map((x) => x.text), ['x'.repeat(120), 'Fix the login crash']);
    assert.ok(apple.reminder('Fix the login crash'));
  });

  it('a removed reminder hides its deliverable, and undo makes a new one', async () => {
    const { os, apple, d } = await synced();
    apple.reminders_.delete(apple.reminder('Fix the login crash').id);
    await os.syncApple();
    assert.equal(d('Fix the login crash').hidden, true);
    await os.syncApple();
    assert.deepEqual(apple.titles(), ['Record the walkthrough']);
    await os.restoreDeliverable(d('Fix the login crash').id);
    await os.syncApple();
    assert.equal(d('Fix the login crash').hidden, false);
    assert.deepEqual(apple.titles(), ['Record the walkthrough', 'Fix the login crash']);
  });

  it('a reminder that was only late brings its deliverable back by itself', async () => {
    const { os, apple, d } = await synced();
    apple.late.add(apple.reminder('Fix the login crash').id);
    await os.syncApple();
    assert.equal(d('Fix the login crash').hidden, true);
    apple.late.clear();
    await os.syncApple();
    assert.equal(d('Fix the login crash').hidden, false);
    assert.equal(apple.work.length, 2);
  });

  it('a moved event moves the deadline and what follows it, and the person needs telling', async () => {
    const { os, apple, id, goal, d } = await synced();
    await os.markCommitmentSent(id, true);
    await os.syncApple();
    apple.event.day = '2026-12-21';
    await os.syncApple();
    assert.deepEqual([goal().commitment!.by, goal().commitment!.sentAt, goal().movedInCalendar], ['2026-12-21', null, true]);
    assert.equal(d('Record the walkthrough').due, null);
    assert.deepEqual([apple.reminder('Record the walkthrough').due, apple.reminder('Fix the login crash').due], ['2026-12-21', '2026-12-17']);
    assert.equal((await os.markCommitmentSent(id, true)).movedInCalendar, false);
  });

  it('an event moved into the past is accepted', async () => {
    const { os, apple, goal } = await synced();
    apple.event.day = '2026-12-10';
    await os.syncApple();
    assert.equal(goal().commitment!.by, '2026-12-10');
    assert.deepEqual((await os.appleSync()).problems, []);
  });

  it("an event's own title and notes are left alone, even when the goal changes", async () => {
    const { os, apple, id } = await synced();
    Object.assign(apple.event, { title: 'DEMO!!', notes: 'bring laptop' });
    await os.syncApple();
    await os.saveGoal({ id, ...SHIP, who: 'Sam', by: '2026-12-21' });
    await os.syncApple();
    assert.deepEqual([apple.event.title, apple.event.notes, apple.event.day], ['DEMO!!', 'bring laptop', '2026-12-21']);
  });

  it('a removed event keeps the goal, until it is put back', async () => {
    const { os, apple, id, goal } = await synced();
    apple.events_.clear();
    await os.syncApple();
    assert.equal(goal().event, 'removed');
    await os.syncApple();
    assert.equal(apple.events_.size, 0);
    await os.putBackEvent(id);
    await os.syncApple();
    assert.deepEqual([goal().event, apple.events_.size], ['ok', 1]);
  });
});

describe('when both sides changed', () => {
  it('Apple wins field by field, and the rest is copied over', async () => {
    const { os, apple, d } = await synced();
    const a = d('Fix the login crash').id;
    apple.fail = 'reminders';
    await os.updateDeliverable(a, { text: 'OS name', due: '2026-12-16' });
    await os.syncApple();
    apple.fail = null;
    apple.reminder('Fix the login crash').title = 'Apple name';
    await os.syncApple();
    assert.equal(d('Apple name').due, '2026-12-16');
    assert.equal(apple.reminder('Apple name').due, '2026-12-16');
  });
});

describe('what sync never does', () => {
  it("touches items with a link of their own, or in other lists and calendars", async () => {
    const { os, apple, id } = await synced();
    apple.events_.set('mine', { id: 'mine', marker: null, title: 'Dentist', notes: '', day: '2026-12-18', home: 'work' });
    apple.reminders_.set('mine', { id: 'mine', marker: 'https://example.com', title: 'Milk', due: null, done: false, home: apple.reminder('Fix the login crash').home });
    apple.reminders_.set('other', { id: 'other', marker: 'os://deliverable/someone-else', title: 'From the iPad', due: null, done: false, home: apple.reminder('Fix the login crash').home });
    await os.deleteGoal(id);
    await os.syncApple();
    await os.setAppleSync(false, true);
    assert.deepEqual([...apple.events_.keys(), ...apple.reminders_.keys()], ['mine', 'mine', 'other']);
  });

  it('changes an item that lost its marker', async () => {
    const { os, apple, d, goal } = await synced();
    apple.reminder('Fix the login crash').marker = null;
    apple.event.marker = null;
    await os.syncApple();
    await os.updateDeliverable(d('Fix the login crash').id, { text: 'Renamed', due: null });
    await os.syncApple();
    await os.removeDeliverable(d('Renamed').id);
    await os.deleteGoal(goal().id);
    await os.syncApple();
    assert.deepEqual([apple.titles(), apple.events_.size], [['Fix the login crash'], 1]);
  });

  it('takes a list still filling up for a deletion', async () => {
    const { os, apple, goal, id } = await synced();
    for (const r of apple.reminders_.keys()) apple.late.add(r);
    await os.syncApple();
    assert.deepEqual(goal().deliverables.map((x) => x.hidden), [false, false]);
    // New work still gets its reminder meanwhile.
    await os.addDeliverable(id, 'Book a room');
    await os.syncApple();
    apple.late.clear();
    await os.syncApple();
    assert.deepEqual(goal().deliverables.map((x) => x.hidden), [false, false, false]);
    assert.equal(apple.work.length, 3);
  });

  it('takes lost access or a failed read for a deletion, or lets them throw', async () => {
    const { os, apple, goal, d } = await synced();
    apple.access = { calendar: 'denied', reminders: 'denied' };
    await os.syncApple();
    apple.access = { calendar: 'granted', reminders: 'granted' };
    apple.fail = 'reminders';
    await os.setDeliverableDone(d('Fix the login crash').id, true);
    await os.syncApple();
    assert.deepEqual((await os.appleSync()).problems, ["Couldn't sync with Reminders. OS will try again."]);
    assert.deepEqual([goal().event, ...goal().deliverables.map((x) => x.hidden)], ['ok', false, false]);
    apple.fail = null;
    await os.syncApple();
    assert.deepEqual((await os.appleSync()).problems, []);
    assert.equal(apple.reminder('Fix the login crash').done, true);
  });
});

describe('finding things again', () => {
  it('works by marker when iCloud changes ids', async () => {
    const { os, apple, d } = await synced();
    const old = apple.reminder('Fix the login crash');
    apple.reminders_.delete(old.id);
    apple.reminders_.set('new-id', { ...old, id: 'new-id', done: true });
    await os.syncApple();
    assert.ok(d('Fix the login crash').doneAt);
    assert.equal(apple.work.length, 2);
  });

  it('makes no duplicate when the app closed before saving the id', async () => {
    const { os, apple, store, d, id } = await synced();
    store.saveLink('reminders', d('Fix the login crash').id, { appleId: null, base: null });
    store.saveLink('calendar', id, { appleId: null, base: null });
    await os.syncApple();
    assert.deepEqual([apple.events_.size, apple.work.length], [1, 2]);
  });

  it('makes the list and calendar again when they are gone, with everything in them', async () => {
    const { os, apple, goal } = await synced();
    apple.homes.clear();
    apple.events_.clear();
    apple.reminders_.clear();
    await os.syncApple();
    assert.deepEqual([apple.homes.size, apple.events_.size, apple.work.length], [2, 1, 2]);
    assert.deepEqual(goal().deliverables.map((x) => x.hidden), [false, false]);
  });

  it('follows an item moved to another calendar or list', async () => {
    const { os, apple, goal } = await synced();
    apple.event.home = 'work';
    apple.event.day = '2026-12-22';
    await os.syncApple();
    assert.equal(goal().commitment!.by, '2026-12-22');
  });
});

describe('a delivered goal', () => {
  it('completes its open reminders, then is left alone, and reopening takes only those back', async () => {
    const { os, apple, id, goal, d } = await synced();
    await os.setDeliverableDone(d('Fix the login crash').id, true);
    await os.setDelivered(id, true);
    await os.syncApple();
    assert.deepEqual(apple.work.map((r) => r.done), [true, true]);
    assert.equal(d('Record the walkthrough').doneAt, null);
    apple.event.day = '2026-12-25';
    await os.syncApple();
    assert.deepEqual([goal().commitment!.by, apple.events_.size], ['2026-12-18', 1]);
    apple.event.day = '2026-12-18';
    await os.setDelivered(id, false);
    await os.syncApple();
    assert.deepEqual([apple.reminder('Record the walkthrough').done, apple.reminder('Fix the login crash').done], [false, true]);
    assert.equal(d('Record the walkthrough').doneAt, null);
  });
});

describe('editing during a sync', () => {
  it('keeps the edit, and removes a reminder made for something just deleted', async () => {
    const { os, apple, id, goal } = await synced();
    apple.whileCreating = async () => { await os.removeDeliverable(goal().deliverables.at(-1)!.id); };
    await os.addDeliverable(id, 'Short lived');
    await os.syncApple();
    await os.syncApple();
    assert.deepEqual(apple.titles(), ['Record the walkthrough', 'Fix the login crash']);

    apple.whileCreating = async () => { await os.updateDeliverable(goal().deliverables.at(-1)!.id, { text: 'After', due: null }); };
    await os.addDeliverable(id, 'Before');
    await os.syncApple();
    await os.syncApple();
    assert.deepEqual(apple.titles(), ['Record the walkthrough', 'Fix the login crash', 'After']);
    assert.equal(goal().deliverables.at(-1)!.text, 'After');
  });
});

describe('turning it on and off', () => {
  it('syncs the half that is allowed', async () => {
    const { os, apple } = await synced(false);
    apple.access.calendar = 'denied';
    const state = await os.setAppleSync(true);
    assert.deepEqual([state.on, state.access], [true, { calendar: 'denied', reminders: 'granted' }]);
    await os.syncApple();
    assert.deepEqual([apple.events_.size, apple.work.length], [0, 2]);
  });

  it('stays off when nothing is allowed', async () => {
    const { os, apple } = await synced(false);
    apple.access = { calendar: 'denied', reminders: 'denied' };
    assert.equal((await os.setAppleSync(true)).on, false);
  });

  it('says when neither iCloud nor the phone can hold a list', async () => {
    const { os, apple, goal } = await synced(false);
    apple.canCreate = false;
    await os.setAppleSync(true);
    await os.syncApple();
    assert.deepEqual((await os.appleSync()).problems, ['Calendar needs iCloud turned on, or a calendar on this phone, to hold your deadlines.', 'Reminders needs iCloud turned on, or a list on this phone, to hold your goals.']);
    assert.equal(goal().event, 'ok');
  });

  it('keeps what it added, and finds it when turned on again', async () => {
    const { os, apple } = await synced();
    await os.setAppleSync(false);
    assert.equal(apple.work.length, 2);
    await os.setAppleSync(true);
    await os.syncApple();
    assert.deepEqual([apple.events_.size, apple.work.length], [1, 2]);
  });

  it('removes what it added when asked, delivered goals included, and when everything is erased', async () => {
    const { os, apple, id } = await synced();
    await os.setDelivered(id, true);
    const off = await os.setAppleSync(false, true);
    assert.deepEqual([off.on, apple.events_.size, apple.work.length], [false, 0, 0]);
    const other = await synced();
    await other.os.eraseEverything();
    assert.deepEqual([other.apple.events_.size, other.apple.work.length, (await other.os.goals()).open.length], [0, 0, 0]);
  });

  it("says so when it couldn't remove them", async () => {
    const { os, apple } = await synced();
    apple.fail = 'reminders';
    const off = await os.setAppleSync(false, true);
    assert.deepEqual([off.on, off.problems], [false, ["Couldn't remove everything OS added. Delete the OS calendar and list in Apple's apps."]]);
  });
});

describe('a brief', () => {
  const write = async (syncGoals: () => Promise<void>) => {
    const store = memoryStore();
    store.addGoal({ text: 'Before', commitment: null }, WED);
    let goals = '';
    const briefs = new BriefService({ store, gateway: () => null, accounts: async () => [], composer: () => async (input) => { goals = input.goals; return '# Good morning'; }, now: () => WED, syncTimeoutMs: 20, syncGoals: () => syncGoals().then(() => void store.addGoal({ text: 'From Apple', commitment: null }, WED)) });
    await briefs.generate({ kind: 'morning', trigger: 'manual' });
    return goals;
  };

  it('reads goals after the sync, and goes on without it when it fails or hangs', async () => {
    assert.match(await write(async () => undefined), /From Apple/);
    assert.doesNotMatch(await write(async () => { throw new Error('no'); }), /From Apple/);
    assert.doesNotMatch(await write(() => new Promise(() => undefined)), /From Apple/);
  });
});

describe('when Apple fails partway', () => {
  it('still syncs the other goals', async () => {
    const { os, apple, id } = await synced();
    await os.saveGoal({ id, ...SHIP, by: '2026-12-21' });
    apple.failOn = 'Show Ana a working demo';
    await os.saveGoal({ text: 'A runner', who: 'Bo', what: 'train together', by: '2026-12-22' });
    await os.syncApple();
    assert.deepEqual([...apple.events_.values()].map((e) => e.title), ['Show Ana a working demo', 'Train together · Bo']);
    assert.deepEqual((await os.appleSync()).problems, ["Couldn't sync with Calendar. OS will try again."]);
    apple.failOn = null;
    await os.syncApple();
    assert.equal(apple.event.day, '2026-12-21');
    assert.deepEqual((await os.appleSync()).problems, []);
  });

  it('finishes making a deleted list again, without taking the rest for deleted', async () => {
    const { os, apple, goal, id } = await synced();
    await os.addDeliverable(id, 'Invite people');
    await os.syncApple();
    apple.homes.delete([...apple.homes].find((h) => h.startsWith('reminders'))!);
    apple.reminders_.clear();
    apple.failOn = 'Fix the login crash';
    await os.syncApple();
    apple.failOn = null;
    await os.syncApple();
    assert.ok(goal().deliverables.every((d) => !d.hidden));
    assert.equal(apple.work.length, 3);
  });

  it('keeps saying so when what it added could not be removed', async () => {
    const { os, apple } = await synced();
    apple.fail = 'reminders';
    await os.setAppleSync(false, true);
    await os.syncApple();
    assert.match((await os.appleSync()).problems.join(), /Couldn't remove everything OS added/);
  });
});

it('a goal delivered while its reminder is being made still completes that reminder', async () => {
  const { os, apple, id } = await synced();
  apple.whileCreating = () => os.setDelivered(id, true);
  await os.addDeliverable(id, 'Invite people');
  await os.syncApple();
  await os.syncApple();
  assert.equal(apple.reminder('Invite people').done, true);
});

describe('goals in Reminders', () => {
  it('are there with their wording and deadline, or with no day while no one expects them', async () => {
    const { os, apple, store, goal } = await synced();
    const { id: _i, home: _h, ...mine } = apple.goals[0]!;
    assert.deepEqual(mine, { marker: `os://goal/${goal().uid}`, title: SHIP.text, due: '2026-12-18', done: false });
    store.addGoal({ text: 'Run', commitment: null }, WED);
    await os.syncApple();
    assert.deepEqual(apple.goals.map((r) => [r.title, r.due]), [[SHIP.text, '2026-12-18'], ['Run', null]]);
  });

  it('follow a new wording and day, and go when the goal is deleted', async () => {
    const { os, apple, id } = await synced();
    await os.saveGoal({ id, ...SHIP, text: 'Someone who demos', by: '2026-12-21' });
    await os.syncApple();
    assert.deepEqual(apple.goals.map((r) => [r.title, r.due]), [['Someone who demos', '2026-12-21']]);
    await os.deleteGoal(id);
    await os.syncApple();
    assert.deepEqual([apple.goals.length, apple.events_.size], [0, 0]);
  });

  it('ticked there are delivered, with their other reminders, and unticked are open again', async () => {
    const { os, apple, goal, d } = await synced();
    apple.goals[0]!.done = true;
    await os.syncApple();
    assert.equal(goal().deliveredAt, WED.toISOString());
    assert.deepEqual(apple.work.map((r) => r.done), [true, true]);
    assert.equal(d('Record the walkthrough').doneAt, null);
    apple.goals[0]!.done = false;
    await os.syncApple();
    await os.syncApple();
    assert.equal(goal().deliveredAt, null);
    assert.deepEqual([...apple.reminders_.values()].map((r) => r.done), [false, false, false]);
  });

  it('delivered in OS are ticked there, and reopening takes it back', async () => {
    const { os, apple, id, goal } = await synced();
    await os.setDelivered(id, true);
    await os.syncApple();
    assert.equal(apple.goals[0]!.done, true);
    await os.setDelivered(id, false);
    await os.syncApple();
    assert.deepEqual([apple.goals[0]!.done, goal().deliveredAt], [false, null]);
  });

  it('renamed or moved there change the goal and its event in the same sync', async () => {
    const { os, apple, id, goal } = await synced();
    await os.markCommitmentSent(id, true);
    await os.syncApple();
    Object.assign(apple.goals[0]!, { title: 'Someone who demos', due: '2026-12-21' });
    await os.syncApple();
    assert.deepEqual([goal().text, goal().commitment!.by, goal().commitment!.sentAt, goal().movedInCalendar], ['Someone who demos', '2026-12-21', null, true]);
    assert.equal(apple.event.day, '2026-12-21');
    assert.match(apple.event.notes, /^Someone who demos/);
    assert.equal(apple.reminder('Record the walkthrough').due, '2026-12-21');
    apple.writes = [];
    await os.syncApple();
    assert.deepEqual(apple.writes, []);
  });

  it('follow a moved event, and get their day back when it was cleared', async () => {
    const { os, apple } = await synced();
    apple.event.day = '2026-12-22';
    await os.syncApple();
    assert.equal(apple.goals[0]!.due, '2026-12-22');
    apple.goals[0]!.due = null;
    await os.syncApple();
    assert.equal(apple.goals[0]!.due, '2026-12-22');
  });

  it('deleted there keep the goal, until put back', async () => {
    const { os, apple, id, goal } = await synced();
    apple.reminders_.delete(apple.goals[0]!.id);
    await os.syncApple();
    await os.syncApple();
    assert.deepEqual([goal().reminder, apple.goals.length], ['removed', 0]);
    await os.putBackReminder(id);
    await os.syncApple();
    assert.deepEqual([goal().reminder, apple.goals.length], ['ok', 1]);
  });
});

describe('what the user adds in Apple', () => {
  const others = (os: Awaited<ReturnType<typeof synced>>['os'], id: number) => os.goals().then((v) => v.open.filter((g) => g.id !== id));

  it('to the OS list becomes a goal once, with its day, and is marked', async () => {
    const { os, apple, id } = await synced();
    const mine = apple.addReminder('  Learn  to sail', { due: '2026-12-30' });
    await os.syncApple();
    const [g] = await others(os, id);
    assert.deepEqual([g!.text, g!.commitment, g!.day], ['Learn to sail', null, '2026-12-30']);
    assert.deepEqual(apple.reminders_.get(mine.id), { ...mine, marker: `os://goal/${g!.uid}` });
    assert.equal(apple.events_.size, 1);
    apple.writes = [];
    await os.syncApple();
    assert.deepEqual([(await others(os, id)).length, apple.writes], [1, []]);
    await os.saveGoal({ id: g!.id, text: g!.text, who: 'Bo', what: 'sail with you', by: '2026-12-30' });
    await os.syncApple();
    assert.equal(apple.events_.size, 2);
  });

  it('keeps a day changed or cleared before anyone expects it', async () => {
    const { os, apple, id } = await synced();
    const mine = apple.addReminder('Sail', { due: '2026-12-30' });
    await os.syncApple();
    apple.reminders_.get(mine.id)!.due = '2027-01-02';
    await os.syncApple();
    assert.equal((await others(os, id))[0]!.day, '2027-01-02');
    apple.reminders_.get(mine.id)!.due = null;
    await os.syncApple();
    assert.equal((await others(os, id))[0]!.day, null);
    assert.equal(apple.reminders_.get(mine.id)!.due, null);
  });

  it('to the OS calendar becomes a goal, with a reminder, and keeps its own notes', async () => {
    const { os, apple, id } = await synced();
    const mine = apple.addEvent('Give a talk', '2026-12-22', { notes: 'Room 4' });
    await os.syncApple();
    const [g] = await others(os, id);
    assert.deepEqual([g!.text, g!.day], ['Give a talk', '2026-12-22']);
    assert.deepEqual(apple.goals.map((r) => [r.title, r.due]), [[SHIP.text, '2026-12-18'], ['Give a talk', '2026-12-22']]);
    await os.saveGoal({ id: g!.id, text: 'Give two talks', who: 'Bo', what: 'give you a talk', by: '2026-12-23' });
    await os.syncApple();
    assert.deepEqual(apple.events_.get(mine.id), { ...mine, marker: `os://goal/${g!.uid}`, title: 'Give two talks', day: '2026-12-23' });
    Object.assign(apple.events_.get(mine.id)!, { title: 'Give one talk', day: '2026-12-24' });
    await os.syncApple();
    const [after] = await others(os, id);
    assert.deepEqual([after!.text, after!.commitment!.by, apple.goals[1]!.title, apple.goals[1]!.due], ['Give one talk', '2026-12-24', 'Give one talk', '2026-12-24']);
    assert.equal(apple.events_.size, 2);
  });

  it('is left alone when done, unnamed, linked, repeating, past, or in another list', async () => {
    const { os, apple, id } = await synced();
    apple.addReminder('Done', { done: true });
    apple.addReminder('  ');
    apple.addReminder('Linked', { marker: 'https://example.com' });
    apple.addReminder('Weekly', { repeats: true });
    apple.addReminder('Elsewhere', { home: 'groceries' });
    apple.addReminder('Fix the login crash');
    apple.addEvent('Past', '2026-12-15');
    apple.addEvent('Weekly', '2026-12-18', { repeats: true });
    apple.addEvent('Elsewhere', '2026-12-18', { home: 'work' });
    apple.writes = [];
    await os.syncApple();
    assert.deepEqual([await others(os, id), apple.writes], [[], []]);
  });

  it('waits while five goals are open, and the card says so', async () => {
    const { os, apple, id } = await synced();
    for (const t of ['A', 'B', 'C', 'D', 'E', 'F']) apple.addReminder(t);
    await os.syncApple();
    assert.deepEqual((await others(os, id)).map((g) => g.text), ['A', 'B', 'C', 'D']);
    assert.deepEqual((await os.appleSync()).problems, ['2 more in the OS list or calendar are waiting. 5 open goals is the most, so deliver or delete one first.']);
    await os.setDelivered(id, true);
    await os.syncApple();
    assert.equal((await os.goals()).open.length, 5);
    assert.deepEqual((await os.appleSync()).problems, ['1 more in the OS list or calendar is waiting. 5 open goals is the most, so deliver or delete one first.']);
  });

  it('keeps a long name in Apple as it was written', async () => {
    const { os, apple, id } = await synced();
    const mine = apple.addReminder('y'.repeat(200));
    await os.syncApple();
    await os.syncApple();
    assert.equal((await others(os, id))[0]!.text.length, 120);
    assert.equal(apple.reminders_.get(mine.id)!.title.length, 200);
  });

  it('is marked on the next sync when marking failed, without a second goal', async () => {
    const { os, apple, id } = await synced();
    const mine = apple.addReminder('Sail');
    apple.failOn = 'Sail';
    await os.syncApple();
    apple.failOn = null;
    await os.syncApple();
    assert.equal((await others(os, id)).length, 1);
    assert.match(apple.reminders_.get(mine.id)!.marker!, /^os:\/\/goal/);
  });

  it('never comes back as a goal once its marker was taken off', async () => {
    const { os, apple, id } = await synced();
    apple.goals[0]!.marker = null;
    await os.syncApple();
    await os.deleteGoal(id);
    await os.syncApple();
    await os.syncApple();
    assert.deepEqual([(await os.goals()).open, apple.titles()], [[], [SHIP.text]]);
  });

  it('stays when sync is turned off and removed, is found again, and is let go when everything is erased', async () => {
    const { os, apple, id } = await synced();
    const mine = apple.addReminder('Sail');
    const talk = apple.addEvent('Give a talk', '2026-12-22');
    await os.syncApple();
    await os.setAppleSync(false, true);
    assert.deepEqual([[...apple.reminders_.keys()], [...apple.events_.keys()]], [[mine.id], [talk.id]]);
    await os.setAppleSync(true);
    await os.syncApple();
    assert.equal((await others(os, id)).length, 2);
    assert.equal(apple.goals.length, 3);
    await os.eraseEverything();
    assert.deepEqual([[...apple.reminders_.values()], [...apple.events_.values()]], [[mine], [talk]].map((x) => x.map((i) => ({ ...i, marker: null }))));
  });

  it('goes when its goal is deleted in OS', async () => {
    const { os, apple, id } = await synced();
    const mine = apple.addReminder('Sail');
    await os.syncApple();
    await os.deleteGoal((await others(os, id))[0]!.id);
    await os.syncApple();
    assert.equal(apple.reminders_.has(mine.id), false);
  });
});

it('a phone updated from before goals were in Reminders gets them there', async () => {
  const sql = memorySql();
  sql.exec(`CREATE TABLE promises (
    id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE, text TEXT NOT NULL,
    who TEXT, what TEXT, by_day TEXT, sent_at TEXT, delivered_at TEXT, shelved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, moved INTEGER NOT NULL DEFAULT 0, event_removed INTEGER NOT NULL DEFAULT 0,
    apple_id TEXT, apple_base TEXT, apple_lost INTEGER NOT NULL DEFAULT 0);
    INSERT INTO promises (uid, text, who, what, by_day, created_at) VALUES ('abc', 'Old goal', 'Ana', 'show you', '2026-12-18', 'x');`);
  const apple = new FakeApple();
  const make = () => createOs({ store: new Store(sql, memorySecrets()), createGateway: () => ({}) as ComposioGateway, phone: apple.phone, now: () => WED });
  await make().setAppleSync(true);
  await make().syncApple();
  assert.deepEqual(apple.goals.map((r) => [r.title, r.due, r.marker]), [['Old goal', '2026-12-18', 'os://goal/abc']]);
});

describe('goals in Reminders, when things overlap', () => {
  const others = async (os: Awaited<ReturnType<typeof synced>>['os'], id: number) => (await os.goals()).open.filter((g) => g.id !== id);

  it('a goal reopened while its reminder is being ticked stays open', async () => {
    const { os, apple, id, goal, d } = await synced();
    const update = apple.updateReminder.bind(apple);
    let reopened = false;
    apple.updateReminder = async (item, change) => {
      await update(item, change);
      if (change.done && !reopened) { reopened = true; await os.setDelivered(id, false); }
    };
    await os.setDelivered(id, true);
    for (let i = 0; i < 3; i++) await os.syncApple();
    assert.equal(goal().deliveredAt, null);
    assert.equal(d('Record the walkthrough').doneAt, null);
    assert.deepEqual([...apple.reminders_.values()].map((r) => r.done), [false, false, false]);
  });

  it("what the user changed on their own item while sync was off isn't undone", async () => {
    const { os, apple, id } = await synced();
    const mine = apple.addReminder('Sail');
    const talk = apple.addEvent('Give a talk', '2026-12-22');
    await os.syncApple();
    await os.setAppleSync(false, true);
    Object.assign(apple.reminders_.get(mine.id)!, { title: 'Sail far', due: '2026-12-30' });
    Object.assign(apple.events_.get(talk.id)!, { title: 'Give a speech', day: '2026-12-23' });
    await os.setAppleSync(true);
    await os.syncApple();
    assert.deepEqual((await others(os, id)).map((g) => [g.text, g.day]).sort(), [['Give a speech', '2026-12-23'], ['Sail far', '2026-12-30']]);
    assert.equal(apple.reminders_.get(mine.id)!.title, 'Sail far');
  });

  it('a tick made before a new item could be marked counts', async () => {
    const { os, apple, id } = await synced();
    const mine = apple.addReminder('Sail');
    apple.failOn = 'Sail';
    await os.syncApple();
    apple.failOn = null;
    apple.reminders_.get(mine.id)!.done = true;
    await os.syncApple();
    assert.deepEqual([(await others(os, id)).length, apple.reminders_.get(mine.id)!.done], [0, true]);
  });

  it('an item named like an open goal stays out after that goal is closed', async () => {
    const { os, apple, id } = await synced();
    apple.addReminder(SHIP.text);
    await os.syncApple();
    await os.setDelivered(id, true);
    await os.syncApple();
    await os.syncApple();
    assert.deepEqual((await os.goals()).open, []);
  });

  it('an event and a reminder with one name are one goal, and both stay the user\'s', async () => {
    const { os, apple, id } = await synced();
    const event = apple.addEvent('Dentist', '2026-12-22');
    const mine = apple.addReminder('Dentist');
    apple.addReminder('Dentist');
    await os.syncApple();
    assert.equal((await others(os, id)).length, 1);
    assert.deepEqual([apple.goals.length, apple.reminders_.get(mine.id)!.due], [2, '2026-12-22']);
    await os.setAppleSync(false, true);
    assert.ok(apple.events_.has(event.id) && apple.reminders_.has(mine.id));
  });

  it('an event named like a goal without a day gives it one', async () => {
    const { os, apple, id } = await synced();
    apple.addReminder('Dentist');
    await os.syncApple();
    apple.addEvent('Dentist', '2026-12-22');
    await os.syncApple();
    assert.deepEqual((await others(os, id)).map((g) => [g.text, g.day]), [['Dentist', '2026-12-22']]);
    assert.equal(apple.goals.at(-1)!.due, '2026-12-22');
  });

  it('an event put back by OS is its own to remove', async () => {
    const { os, apple, id } = await synced();
    const mine = apple.addEvent('Give a talk', '2026-12-22');
    await os.syncApple();
    apple.events_.delete(mine.id);
    await os.syncApple();
    await os.putBackEvent((await others(os, id))[0]!.id);
    await os.syncApple();
    assert.equal(apple.events_.size, 2);
    await os.setAppleSync(false, true);
    assert.equal(apple.events_.size, 0);
  });

  it('a name cut in the middle of an emoji is left as written', async () => {
    const { os, apple } = await synced();
    const title = `${'y'.repeat(119)}🚀 and more`;
    const mine = apple.addReminder(title);
    await os.syncApple();
    await os.syncApple();
    assert.equal(apple.reminders_.get(mine.id)!.title, title);
  });

  it('an event that was waiting gets its reminder in the sync that made room', async () => {
    const { os, apple } = await synced();
    for (const t of ['A', 'B', 'C', 'D']) apple.addReminder(t);
    await os.syncApple();
    apple.addEvent('Give a talk', '2026-12-22');
    await os.syncApple();
    apple.reminder('A').done = true;
    await os.syncApple();
    assert.ok(apple.reminder('Give a talk'));
    assert.deepEqual((await os.appleSync()).problems, []);
  });

  it("a repeating event isn't deleted with its goal", async () => {
    const { os, apple, id } = await synced();
    const mine = apple.addEvent('Give a talk', '2026-12-22');
    await os.syncApple();
    apple.events_.get(mine.id)!.repeats = true;
    await os.deleteGoal((await others(os, id))[0]!.id);
    await os.syncApple();
    assert.ok(apple.events_.has(mine.id));
  });
});
