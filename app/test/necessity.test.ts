import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { promise } from '../src/core/commit';
import type { ComposioGateway } from '../src/core/composio';
import { Store } from '../src/core/db';
import { goalLine, goalReminders, goalsForBrief, noteText, type Deliverable, type Goal } from '../src/core/goals';
import { createOs } from '../src/core/os';
import { memorySecrets, memorySql, memoryStore, stubModel } from './helpers';

// A Wednesday, at midday local time, so day math doesn't depend on the test machine's timezone.
const WED = new Date(2026, 11, 16, 12, 0);
const ANA = { who: 'Ana', what: 'show you a working demo', by: '2026-12-18' };
const SHIP = { text: 'Someone who ships in public', ...ANA };

function setup(clock = { now: WED }, store = memoryStore()) {
  const reminders: Array<Array<{ id: string }>> = [];
  const os = createOs({ store, createGateway: () => ({}) as ComposioGateway, now: () => clock.now, onGoalsChanged: (r) => reminders.push(r) });
  return { store, os, clock, reminders };
}

const deliverable = (over: Partial<Deliverable> = {}): Deliverable => ({ id: 1, uid: 'd1', goalId: 1, text: 'Record the walkthrough', due: null, doneAt: null, hidden: false, ...over });
const goal = (over: Partial<Goal> = {}): Goal => ({
  id: 1, uid: 'g1', text: SHIP.text, commitment: { ...ANA, sentAt: 'x' }, deliverables: [], deliveredAt: null, shelved: false, createdAt: '', movedInCalendar: false, event: 'ok', ...over,
});

describe('a goal', () => {
  it('needs who you become, who expects it, what and when', async () => {
    const { os } = setup();
    await assert.rejects(os.saveGoal({ ...SHIP, text: ' ' }), /become/);
    await assert.rejects(os.saveGoal({ ...SHIP, who: '' }), /who/);
    await assert.rejects(os.saveGoal({ ...SHIP, what: '' }), /what/);
    await assert.rejects(os.saveGoal({ ...SHIP, by: '' }), /Pick a day/);
    await assert.rejects(os.saveGoal({ ...SHIP, by: '2026-12-15' }), /today or a day ahead/);
    await assert.rejects(os.saveGoal({ ...SHIP, text: 'x'.repeat(121) }), /120/);
    await assert.rejects(os.saveGoal({ ...SHIP, who: 'x'.repeat(61) }), /60/);
    const g = await os.saveGoal({ ...SHIP, text: '  Someone   who ships in public ', who: ' Ana ' });
    assert.equal(g.text, SHIP.text);
    assert.deepEqual(g.commitment, { ...ANA, sentAt: null });
  });

  it('stops at five open ones', async () => {
    const { os } = setup();
    const made = [];
    for (let i = 0; i < 5; i++) made.push(await os.saveGoal({ ...SHIP, text: `Goal ${i}` }));
    assert.equal((await os.goals()).canAdd, false);
    await assert.rejects(os.saveGoal(SHIP), /5 open goals/);
    await os.setDelivered(made[0]!.id, true);
    await os.saveGoal(SHIP);
    await assert.rejects(os.setDelivered(made[0]!.id, false), /5 open goals/);
  });

  it('becomes a draft again when the promise changes, and only then', async () => {
    const { os } = setup();
    const { id } = await os.saveGoal(SHIP);
    assert.equal((await os.markCommitmentSent(id, true)).commitment!.sentAt, WED.toISOString());
    assert.equal((await os.saveGoal({ id, ...SHIP, text: 'A builder' })).commitment!.sentAt, WED.toISOString());
    assert.equal((await os.saveGoal({ id, ...SHIP, by: '2026-12-21' })).commitment!.sentAt, null);
  });

  it('can be reworded after its deadline without picking a new day', async () => {
    const { os, clock } = setup();
    const { id } = await os.saveGoal(SHIP);
    clock.now = new Date(2026, 11, 20, 12);
    assert.equal((await os.saveGoal({ id, ...SHIP, text: 'A builder' })).text, 'A builder');
    await assert.rejects(os.saveGoal({ id, ...SHIP, by: '2026-12-19' }), /today or a day ahead/);
  });

  it('lists the soonest deadline first, then goals no one expects, and can be deleted', async () => {
    const { os, store } = setup();
    await os.saveGoal({ ...SHIP, text: 'Later', by: '2026-12-30' });
    const soon = await os.saveGoal({ ...SHIP, text: 'Soon' });
    store.addGoal({ text: 'No one', commitment: null }, WED);
    assert.deepEqual((await os.goals()).open.map((g) => g.text), ['Soon', 'Later', 'No one']);
    await os.deleteGoal(soon.id);
    assert.deepEqual((await os.goals()).open.map((g) => g.text), ['Later', 'No one']);
    await assert.rejects(os.deleteGoal(soon.id), /not found/);
  });
});

describe('deliverables', () => {
  it('are added, ticked, edited and removed, up to seven', async () => {
    const { os } = setup();
    const { id } = await os.saveGoal(SHIP);
    await assert.rejects(os.addDeliverable(id, ' '), /Write what/);
    const a = (await os.addDeliverable(id, ' Record the  walkthrough ')).deliverables[0]!;
    assert.deepEqual([a.text, a.due, a.doneAt], ['Record the walkthrough', null, null]);
    assert.equal((await os.setDeliverableDone(a.id, true)).deliverables[0]!.doneAt, WED.toISOString());
    const edited = (await os.updateDeliverable(a.id, { text: 'Record it', due: '2026-12-17' })).deliverables[0]!;
    assert.deepEqual([edited.text, edited.due], ['Record it', '2026-12-17']);
    for (let i = 0; i < 6; i++) await os.addDeliverable(id, `Step ${i}`);
    await assert.rejects(os.addDeliverable(id, 'One more'), /7/);
    assert.equal((await os.removeDeliverable(a.id)).deliverables.length, 6);
  });

  it('keep their own day when the deadline moves, and follow it otherwise', async () => {
    const { os } = setup();
    const { id } = await os.saveGoal(SHIP);
    await os.addDeliverable(id, 'Own day', '2026-12-17');
    await os.addDeliverable(id, 'On the deadline', ANA.by);
    const g = await os.saveGoal({ id, ...SHIP, by: '2026-12-21' });
    assert.deepEqual(g.deliverables.map((d) => d.due), ['2026-12-17', null]);
  });

  it('stay open when the goal is delivered, and it can be reopened', async () => {
    const { os } = setup();
    const { id } = await os.saveGoal(SHIP);
    await os.addDeliverable(id, 'Record it');
    const done = await os.setDelivered(id, true);
    assert.equal(done.deliveredAt, WED.toISOString());
    assert.equal(done.deliverables[0]!.doneAt, null);
    const view = await os.goals();
    assert.deepEqual([view.open.length, view.delivered.length], [0, 1]);
    assert.equal((await os.setDelivered(id, false)).deliveredAt, null);
  });
});

describe('the words', () => {
  it('say the promise about the person', () => {
    assert.equal(promise('show you a working demo', 'Ana'), 'Show Ana a working demo');
    assert.equal(promise("teach you what I've learned, in a 20-minute session", 'Sam'), "Teach Sam what I've learned, in a 20-minute session");
    assert.equal(promise('have you over for dinner', 'Kim'), 'Have Kim over for dinner');
    assert.equal(promise('train together', 'Ana'), 'Train together · Ana');
    // A name holding $& is a name, not a pattern.
    assert.equal(promise('show you it', '$& Co'), 'Show $& Co it');
  });

  it('reach the brief as one line, with what is still to deliver', () => {
    const g = goal({ deliverables: [deliverable(), deliverable({ id: 2, text: 'Fix the login crash' }), deliverable({ id: 3, text: 'Done one', doneAt: 'x' }), deliverable({ id: 4, text: 'Hidden one', hidden: true })] });
    assert.equal(goalLine(g, WED), '- Someone who ships in public (committed: show you a working demo — to Ana, by Fri 18 Dec, 2 days left; still to deliver: Record the walkthrough, Fix the login crash)');
    assert.equal(goalLine(goal({ commitment: { ...ANA, sentAt: null } }), WED), '- Someone who ships in public (commitment drafted, not sent: show you a working demo — to Ana, by Fri 18 Dec)');
    assert.equal(goalsForBrief([goal({ commitment: null }), goal({ deliveredAt: 'x' })], WED), '- Someone who ships in public (no one is expecting this yet)');
  });

  it('go to Notes as plain text', () => {
    const g = goal({ deliverables: [deliverable({ doneAt: 'x' }), deliverable({ id: 2, text: 'Fix the login crash', due: '2026-12-17' }), deliverable({ id: 3, text: 'Hidden', hidden: true })] });
    assert.equal(noteText(g), 'Someone who ships in public\nShow Ana a working demo, by Fri 18 Dec 2026\n\nWhat must I deliver by the deadline?\n[x] Record the walkthrough\n[ ] Fix the login crash, by Thu 17 Dec');
  });
});

describe('goal reminders', () => {
  it('come the evening before, listing what is left, and each morning while a draft is unsent', () => {
    const sent = goal({ deliverables: [deliverable(), deliverable({ id: 2, text: 'Done', doneAt: 'x' })] });
    const draft = goal({ id: 2, commitment: { who: 'Sam', what: 'train together', by: '2026-12-20', sentAt: null } });
    const list = goalReminders([sent, draft, goal({ id: 3, commitment: null })], WED);
    assert.deepEqual(list.map((r) => [r.id, r.at.getDate(), r.at.getHours()]), [['commit-eve-1-2026-12-18', 17, 18], ['commit-send-2', 17, 9]]);
    // Only the one about a deadline can mark it delivered.
    assert.deepEqual(list.map((r) => r.delivers), [1, undefined]);
    assert.equal(list[0]!.title, 'Tomorrow: Show Ana a working demo');
    assert.equal(list[0]!.body, 'Still to deliver: Record the walkthrough');
    assert.deepEqual(goalReminders([sent], new Date(2026, 11, 17, 19)), []);
  });

  it('stop asking to send a message once its day has passed', () => {
    const store = memoryStore();
    store.addGoal({ text: 'Late', commitment: { who: 'Ana', what: 'show you a demo', by: '2026-12-15', sentAt: null } }, WED);
    assert.deepEqual(goalReminders(store.openGoals(), WED), []);
  });

  it('are set again whenever goals change', async () => {
    const { os, reminders } = setup();
    const { id } = await os.saveGoal(SHIP);
    await os.setDelivered(id, true);
    assert.deepEqual(reminders.map((r) => r.length), [1, 0]);
  });
});

describe('goals from the weekly Big 3', () => {
  const OLD = `CREATE TABLE goals (id INTEGER PRIMARY KEY AUTOINCREMENT, week_start TEXT NOT NULL, position INTEGER NOT NULL,
    text TEXT NOT NULL, done_at TEXT, created_at TEXT NOT NULL`;
  const open = (sql = memorySql()) => setup({ now: WED }, new Store(sql, memorySecrets()));

  it('become open, delivered or earlier goals, with their commitments, once', async () => {
    const sql = memorySql();
    sql.exec(`${OLD}, commit_who TEXT, commit_what TEXT, commit_by TEXT, commit_sent_at TEXT);
      INSERT INTO goals (week_start, position, text, done_at, created_at, commit_who, commit_what, commit_by, commit_sent_at) VALUES
      ('2026-12-14', 0, 'Ship the beta', NULL, 'c1', 'Ana', 'show you a working demo', '2026-12-18', 's1'),
      ('2026-12-14', 1, 'Run 3x', 'd1', 'c2', NULL, NULL, NULL, NULL),
      ('2026-12-07', 0, 'ship the BETA', NULL, 'c3', NULL, NULL, NULL, NULL),
      ('2026-12-07', 1, 'Call mum', NULL, 'c4', NULL, NULL, NULL, NULL),
      ('2026-11-02', 0, 'Learn Spanish', NULL, 'c5', NULL, NULL, NULL, NULL);`);
    const { os } = open(sql);
    const view = await os.goals();
    assert.deepEqual(view.open.map((g) => [g.text, g.commitment]), [['Ship the beta', { ...ANA, sentAt: 's1' }], ['Call mum', null]]);
    assert.deepEqual(view.delivered.map((g) => [g.text, g.deliveredAt]), [['Run 3x', 'd1']]);
    assert.deepEqual(view.earlier.map((g) => g.text), ['Learn Spanish']);
    assert.equal(sql.get("SELECT name FROM sqlite_master WHERE name = 'goals'"), null);
    const again = await open(sql).os.goals();
    assert.deepEqual([again.open.length, again.delivered.length, again.earlier.length], [2, 1, 1]);
    const back = await os.pickUpGoal(view.earlier[0]!.id);
    assert.equal(back.shelved, false);
  });

  it('carry over from before commitments, and from WOOP', async () => {
    const sql = memorySql();
    sql.exec(`${OLD}); INSERT INTO goals (week_start, position, text, created_at) VALUES ('2026-12-14', 0, 'Ship the beta', 'x');`);
    assert.deepEqual((await open(sql).os.goals()).open.map((g) => [g.text, g.commitment]), [['Ship the beta', null]]);

    const woop = memorySql();
    woop.exec(`CREATE TABLE woops (id INTEGER PRIMARY KEY AUTOINCREMENT, week_start TEXT NOT NULL UNIQUE, wish TEXT NOT NULL, created_at TEXT NOT NULL, result TEXT, reviewed_at TEXT);
      INSERT INTO woops (week_start, wish, created_at, result, reviewed_at) VALUES ('2026-12-07', 'Run 3x', 'c1', 'achieved', 'r1'), ('2026-12-14', 'Ship it', 'c2', NULL, NULL);`);
    const view = await open(woop).os.goals();
    assert.deepEqual([view.open.map((g) => g.text), view.delivered.map((g) => [g.text, g.deliveredAt])], [['Ship it'], [['Run 3x', 'r1']]]);
    assert.equal(woop.get("SELECT name FROM sqlite_master WHERE name LIKE 'woop%'"), null);
  });

  it('do not reopen one carried over and finished, and keep the commitment of either copy', () => {
    const sql = memorySql();
    sql.exec(`${OLD}, commit_who TEXT, commit_what TEXT, commit_by TEXT, commit_sent_at TEXT);
      INSERT INTO goals (week_start, position, text, done_at, created_at, commit_who, commit_what, commit_by) VALUES
        ('2026-12-07', 0, 'Ship beta', NULL, 'a', 'Ana', 'show you a demo', '2026-12-18'), ('2026-12-14', 0, 'Ship beta', 'd', 'b', NULL, NULL, NULL),
        ('2026-12-07', 1, 'Run 3x', NULL, 'a', 'Bo', 'train together', '2026-12-19'), ('2026-12-14', 1, 'run 3x', NULL, 'b', NULL, NULL, NULL);`);
    const store = new Store(sql, memorySecrets());
    store.moveWeeklyGoals(WED);
    assert.deepEqual(store.openGoals().map((g) => [g.text, g.commitment?.who]), [['run 3x', 'Bo']]);
    assert.deepEqual(store.deliveredGoals().map((g) => g.text), ['Ship beta']);
  });

  it('keep every open one when there are more than five', async () => {
    const sql = memorySql();
    sql.exec(`${OLD});`);
    for (let i = 0; i < 6; i++) sql.run('INSERT INTO goals (week_start, position, text, created_at) VALUES (?, ?, ?, ?)', i < 3 ? '2026-12-14' : '2026-12-07', i % 3, `Goal ${i}`, 'x');
    const view = await open(sql).os.goals();
    assert.equal(view.open.length, 6);
    assert.equal(view.canAdd, false);
  });
});

describe('goals in a brief', () => {
  it('reach the model as they stand', async () => {
    const model = stubModel();
    const os = createOs({ store: memoryStore(), createGateway: () => ({}) as ComposioGateway, now: () => WED, localModel: () => model });
    await os.saveGoal(SHIP);
    await os.generateBrief('evening');
    assert.ok(model.prompts[0]!.includes('<goals>\n- Someone who ships in public (commitment drafted, not sent: show you a working demo — to Ana, by Fri 18 Dec)\n</goals>'));
  });
});
