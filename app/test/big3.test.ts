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

const goal = (over: Partial<Goal> = {}): Goal => ({ id: 1, weekStart: '2026-11-23', position: 0, text: 'Ship the beta', doneAt: null, createdAt: '', ...over });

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
    assert.equal(goalsForBrief([goal(), goal({ id: 2, text: 'Run 3x', doneAt: 'x' })]), '- Ship the beta\n- Run 3x (done)');
    const model = stubModel();
    const store = memoryStore();
    const os = createOs({ store, createGateway: () => ({}) as ComposioGateway, now: () => WED, localModel: () => model });
    await os.saveGoals(['Ship the beta']);
    await os.generateBrief('evening');
    assert.ok(model.prompts[0]!.includes('<goals>\n- Ship the beta\n</goals>'));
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
