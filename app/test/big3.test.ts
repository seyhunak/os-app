import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { goalReminders, goalsForBrief, weekStartOf, type Goal } from '../src/core/big3';
import type { ComposioGateway } from '../src/core/composio';
import { Store } from '../src/core/db';
import { createOs } from '../src/core/os';
import { memorySecrets, memorySql, memoryStore, stubModel } from './helpers';

// A Wednesday, at midday local time, so the week math doesn't depend on the test machine's timezone.
const WED = new Date(2026, 10, 25, 12, 0);

function goalsOs(clock = { now: WED }, store = memoryStore()) {
  const reminders: unknown[][] = [];
  const os = createOs({ store, createGateway: () => ({}) as ComposioGateway, now: () => clock.now, onGoalsChanged: (r) => reminders.push(r) });
  return { store, os, reminders, clock };
}

const goal = (over: Partial<Goal> = {}): Goal => ({ id: 1, weekStart: '2026-11-23', position: 0, text: 'Ship the beta', doneAt: null, createdAt: '', commitment: null, ...over });

describe('weeks', () => {
  it('start on Monday', () => {
    assert.equal(weekStartOf(WED), '2026-11-23');
    assert.equal(weekStartOf(new Date(2026, 10, 23, 0, 5)), '2026-11-23');
    assert.equal(weekStartOf(new Date(2026, 10, 29, 23, 55)), '2026-11-23');
  });
});

describe('the Big 3', () => {
  it('saves up to three goals in order, dropping blanks and repeats', async () => {
    const { os } = goalsOs();
    const { goals } = await os.saveGoals(['  Ship   the beta ', '', 'Run 3x', 'ship the beta']);
    assert.deepEqual(goals.map((g) => [g.position, g.text]), [[0, 'Ship the beta'], [1, 'Run 3x']]);
    assert.deepEqual((await os.goals()).goals.map((g) => g.text), ['Ship the beta', 'Run 3x']);
  });

  it('refuses none, more than three, or a goal that runs too long', async () => {
    const { os } = goalsOs();
    await assert.rejects(os.saveGoals(['', ' ']), /at least one/);
    await assert.rejects(os.saveGoals(['a', 'b', 'c', 'd']), /3 goals/);
    await assert.rejects(os.saveGoals(['x'.repeat(121)]), /120 characters/);
  });

  it('ticks goals off, and keeps them done through an edit', async () => {
    const { os } = goalsOs();
    const { goals } = await os.saveGoals(['Ship the beta', 'Run 3x']);
    assert.ok((await os.setGoalDone(goals[0]!.id, true)).doneAt);
    const edited = (await os.saveGoals(['Run 3x', 'Ship the beta', 'Call mum'])).goals;
    assert.deepEqual(edited.map((g) => [g.text, g.doneAt !== null]), [['Run 3x', false], ['Ship the beta', true], ['Call mum', false]]);
    assert.equal((await os.setGoalDone(edited[1]!.id, false)).doneAt, null);
    await assert.rejects(os.setGoalDone(999, true), /not found/);
  });

  it("offers last week's open goals to carry over, up to three in all", async () => {
    const clock = { now: new Date(2026, 10, 18, 12, 0) };
    const { os } = goalsOs(clock);
    const last = (await os.saveGoals(['Ship the beta', 'Run 3x', 'Call mum'])).goals;
    await os.setGoalDone(last[1]!.id, true);
    clock.now = WED;
    await os.saveGoals(['Write the post', 'call mum']);
    const view = await os.goals();
    assert.deepEqual(view.carryOver.map((g) => g.text), ['Ship the beta']);
    assert.deepEqual(view.past.map((w) => [w.weekStart, w.goals.length]), [['2026-11-16', 3]]);
    assert.deepEqual((await os.carryOver()).goals.map((g) => g.text), ['Write the post', 'call mum', 'Ship the beta']);
    assert.deepEqual((await os.goals()).carryOver, []);
  });

  it('reach the brief as one line each, finished ones marked', async () => {
    assert.equal(goalsForBrief([goal(), goal({ id: 2, text: 'Run 3x', doneAt: 'x' })], WED), '- Ship the beta (no one is expecting this yet)\n- Run 3x (done)');
    const model = stubModel();
    const store = memoryStore();
    const os = createOs({ store, createGateway: () => ({}) as ComposioGateway, now: () => WED, localModel: () => model });
    await os.saveGoals(['Ship the beta']);
    await os.generateBrief('evening');
    assert.ok(model.prompts[0]!.includes('<goals>\n- Ship the beta (no one is expecting this yet)\n</goals>'));
    assert.ok(model.prompts[0]!.includes('Make it necessary:'));
  });
});

describe('goal reminders', () => {
  it("say on Friday what's still open, and nudge on Monday once you've used it", () => {
    const list = goalReminders([goal(), goal({ id: 2, text: 'Run 3x', doneAt: 'x' })], WED);
    assert.deepEqual(list.map((r) => [r.id, r.at.getDay(), r.at.getHours()]), [['goals-friday-2026-11-23', 5, 16], ['goals-monday-2026-11-30', 1, 9]]);
    assert.equal(list[0]!.title, '1 of 2 still open');
    assert.equal(list[0]!.body, 'Ship the beta');
  });

  it('skip Friday once everything is done or Friday has passed, and stay quiet for someone who never set goals', () => {
    assert.deepEqual(goalReminders([goal({ doneAt: 'x' })], WED).map((r) => r.id), ['goals-monday-2026-11-30']);
    assert.deepEqual(goalReminders([goal()], new Date(2026, 10, 28, 12)).map((r) => r.id), ['goals-monday-2026-11-30']);
    assert.deepEqual(goalReminders([], WED, false), []);
  });

  it('are set again whenever goals change', async () => {
    const { os, reminders } = goalsOs();
    const { goals } = await os.saveGoals(['Ship the beta']);
    await os.setGoalDone(goals[0]!.id, true);
    assert.equal(reminders.length, 2);
    assert.equal(reminders[0]!.length, 2);
    assert.equal(reminders[1]!.length, 1);
  });
});

describe('weeks set with WOOP', () => {
  it("become goals: each wish is that week's first goal, done when the week was achieved", () => {
    const sql = memorySql();
    sql.exec(`CREATE TABLE woops (id INTEGER PRIMARY KEY AUTOINCREMENT, week_start TEXT NOT NULL UNIQUE, wish TEXT NOT NULL,
      outcome TEXT NOT NULL, obstacle TEXT NOT NULL, obstacle_tag TEXT NOT NULL, cue TEXT NOT NULL,
      plan TEXT NOT NULL, created_at TEXT NOT NULL, result TEXT, review_note TEXT, reviewed_at TEXT);
      CREATE TABLE woop_checkins (woop_id INTEGER NOT NULL, date TEXT NOT NULL, progressed INTEGER NOT NULL,
      obstacle_hit INTEGER NOT NULL, plan_used INTEGER NOT NULL, PRIMARY KEY (woop_id, date));`);
    sql.run("INSERT INTO woops (week_start, wish, outcome, obstacle, obstacle_tag, cue, plan, created_at, result, reviewed_at) VALUES ('2026-11-16', 'Run 3x', '', 'tired', 'fatigue', 'evening', 'walk', 'c1', 'achieved', 'r1')");
    sql.run("INSERT INTO woops (week_start, wish, outcome, obstacle, obstacle_tag, cue, plan, created_at) VALUES ('2026-11-23', 'Ship the beta', '', 'polish', 'perfectionism', 'afternoon', 'ship', 'c2')");
    const store = new Store(sql, memorySecrets());
    assert.deepEqual(store.listGoals('2026-11-16').map((g) => [g.text, g.doneAt]), [['Run 3x', 'r1']]);
    assert.deepEqual(store.listGoals('2026-11-23').map((g) => [g.text, g.doneAt]), [['Ship the beta', null]]);
    assert.equal(sql.get("SELECT name FROM sqlite_master WHERE name LIKE 'woop%'"), null);
    // Opening the store again changes nothing.
    new Store(sql, memorySecrets());
    assert.equal(store.listGoals('2026-11-23').length, 1);
  });
});

const ANA = { who: 'Ana', what: 'show you a working demo', by: '2026-11-27' };

describe('commitments', () => {
  it('are drafted, then made when sent, and reach the brief', async () => {
    const { os } = goalsOs();
    const [g] = (await os.saveGoals(['Ship the beta'])).goals;
    assert.deepEqual(await os.suggestCommitment(g!.id), { what: 'show you a working demo', by: '2026-11-27' });
    const drafted = await os.setCommitment(g!.id, { who: '  Ana ', what: ANA.what, by: ANA.by });
    assert.deepEqual(drafted.commitment, { ...ANA, sentAt: null });
    const made = await os.markCommitmentSent(g!.id, true);
    assert.equal(made.commitment!.sentAt, WED.toISOString());
    assert.equal(goalsForBrief([made], WED), '- Ship the beta (committed: show you a working demo — to Ana, by Fri 27 Nov, 2 days left)');
    // Saving it unchanged keeps it sent; changing the day makes it a new draft.
    assert.equal((await os.setCommitment(g!.id, ANA)).commitment!.sentAt, WED.toISOString());
    assert.equal((await os.setCommitment(g!.id, { ...ANA, by: '2026-11-28' })).commitment!.sentAt, null);
    assert.equal((await os.clearCommitment(g!.id)).commitment, null);
  });

  it('survive editing the Big 3', async () => {
    const { os } = goalsOs();
    const [g] = (await os.saveGoals(['Ship the beta'])).goals;
    await os.setCommitment(g!.id, ANA);
    const { goals } = await os.saveGoals(['Run 3x', 'ship the beta']);
    assert.deepEqual(goals[1]!.commitment, { ...ANA, sentAt: null });
    assert.equal(goals[0]!.commitment, null);
  });

  it('refuse a missing who or what, too long, or a day gone by', async () => {
    const { os } = goalsOs();
    const [g] = (await os.saveGoals(['Ship the beta'])).goals;
    await assert.rejects(os.setCommitment(g!.id, { ...ANA, who: ' ' }), /who/);
    await assert.rejects(os.setCommitment(g!.id, { ...ANA, what: '' }), /what/);
    await assert.rejects(os.setCommitment(g!.id, { ...ANA, who: 'x'.repeat(61) }), /60/);
    await assert.rejects(os.setCommitment(g!.id, { ...ANA, by: '2026-11-24' }), /today or a day ahead/);
    await assert.rejects(os.setCommitment(g!.id, { ...ANA, by: 'Friday' }), /Pick a day/);
    await assert.rejects(os.markCommitmentSent(g!.id, true), /not found/);
  });

  it('carry over when still ahead, and stay behind once passed', async () => {
    const clock = { now: new Date(2026, 10, 18, 12) };
    const { os } = goalsOs(clock);
    const goals = (await os.saveGoals(['Ship the beta', 'Run 3x'])).goals;
    await os.setCommitment(goals[0]!.id, { ...ANA, by: '2026-11-27' });
    await os.setCommitment(goals[1]!.id, { who: 'Sam', what: 'train together', by: '2026-11-20' });
    clock.now = WED;
    const moved = (await os.carryOver()).goals;
    assert.deepEqual(moved.map((g) => [g.text, g.commitment?.who ?? null]), [['Ship the beta', 'Ana'], ['Run 3x', null]]);
  });

  it('remind the evening before once sent, and each morning while only drafted', () => {
    const sent = goal({ commitment: { ...ANA, sentAt: 'x' } });
    const draft = goal({ id: 2, text: 'Run 3x', commitment: { who: 'Sam', what: 'train together', by: '2026-11-29', sentAt: null } });
    const list = goalReminders([sent, draft], WED).filter((r) => r.id.startsWith('commit'));
    assert.deepEqual(list.map((r) => [r.id, r.at.getDate(), r.at.getHours()]), [['commit-eve-1-2026-11-27', 26, 18], ['commit-send-2', 26, 9]]);
    assert.equal(list[0]!.title, 'Tomorrow: show you a working demo');
    assert.equal(goalReminders([sent], new Date(2026, 10, 26, 19)).filter((r) => r.id.startsWith('commit')).length, 0);
  });
});

describe('an older phone', () => {
  it('gains the commitment columns and keeps its goals', () => {
    const sql = memorySql();
    sql.exec(`CREATE TABLE goals (id INTEGER PRIMARY KEY AUTOINCREMENT, week_start TEXT NOT NULL, position INTEGER NOT NULL,
      text TEXT NOT NULL, done_at TEXT, created_at TEXT NOT NULL);
      INSERT INTO goals (week_start, position, text, created_at) VALUES ('2026-11-23', 0, 'Ship the beta', 'x');`);
    const store = new Store(sql, memorySecrets());
    const [g] = store.listGoals('2026-11-23');
    assert.equal(g!.commitment, null);
    assert.ok(store.setCommitment(g!.id, { ...ANA, sentAt: null }));
    assert.equal(store.listGoals('2026-11-23')[0]!.commitment!.who, 'Ana');
  });
});
