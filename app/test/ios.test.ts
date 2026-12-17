import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ComposioGateway } from '../src/core/composio';
import type { Brief } from '../src/core/db';
import { draftSubject } from '../src/core/commit';
import { createOs, type Glance } from '../src/core/os';
import type { PhoneData } from '../src/core/phone';
import { canGoLive, deadlineFrame, nextMidnight, widgetFrame, widgetTimeline } from '../src/glance';
import { sharedText, withDraft } from '../src/incoming';
import { memoryStore, stubModel } from './helpers';

// A Wednesday, in local time, so the hours and days here don't depend on the machine's timezone.
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0);
const WED = at(16, 12);
const SHIP = { text: 'Someone who ships in public', who: 'Ana', what: 'show you a working demo', by: '2026-12-18' };
const BRIEF = `# Good morning
### Signals
- ⚡ [Slack] Review the copy → Today. | Goal: Ship | Score: 70
- 🔥 [Gmail] Reply to Ana about the demo → She is waiting. | Goal: Ship | Score: 92
### Left Out
Nothing left out.`;

function setup(now = WED, over: { execute?: ComposioGateway['execute']; phone?: PhoneData; onWriting?: (on: boolean) => void } = {}) {
  const clock = { now };
  const store = memoryStore();
  store.setSecret('composio', 'ak_test');
  store.setSetting('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone);
  store.setSetting('selected_toolkits', JSON.stringify(['gmail', 'apple_calendar']));
  const glances: Glance[] = [];
  const calls: string[] = [];
  const model = stubModel(BRIEF);
  const gateway = {
    listActiveAccounts: async () => [{ id: 'ca_1', toolkit: 'gmail', label: 'gmail' }],
    execute: over.execute ?? (async (slug: string) => { calls.push(slug); return { messages: [] }; }),
  } as unknown as ComposioGateway;
  const os = createOs({ store, createGateway: () => gateway, localModel: () => model, now: () => clock.now, onGlanceChanged: (g) => glances.push(g), ...(over.phone ? { phone: over.phone } : {}), ...(over.onWriting ? { onWriting: over.onWriting } : {}) });
  return { os, store, clock, glances, calls, model };
}

describe('reading tools in the background', () => {
  it('does nothing until it is turned on', async () => {
    const { os, calls } = setup();
    assert.equal(await os.prefetch(), null);
    assert.equal(calls.length, 0);
    assert.equal((await os.status()).backgroundRefresh, false);
  });

  it('waits for the morning, so the one read of the day is not spent at night', async () => {
    const { os, calls } = setup(at(16, 3));
    await os.setBackgroundRefresh(true);
    assert.equal(await os.prefetch(), null);
    assert.equal(calls.length, 0);
  });

  it('reads once, writes no brief, and the next brief reuses it', async () => {
    const { os, calls, model, clock } = setup(at(16, 6));
    await os.setBackgroundRefresh(true);
    assert.equal(await os.prefetch(), 1);
    assert.equal(await os.prefetch(), 1);
    assert.equal(calls.length, 1);
    assert.equal(model.prompts.length, 0);
    assert.equal((await os.briefs()).briefs.length, 0);
    clock.now = at(16, 8);
    const brief = await os.generateBrief('morning');
    assert.equal(brief.sources.find((s) => s.toolkit === 'gmail')!.status, 'cache');
    assert.equal(calls.length, 1);
  });

  it('leaves what is on the phone to the brief, which reads it fresh', async () => {
    let read = 0;
    const phone: PhoneData = { supports: () => true, access: async () => 'granted', requestAccess: async () => 'granted', events: async () => { read += 1; return []; }, reminders: async () => [] };
    const { os } = setup(at(16, 6), { phone });
    await os.setBackgroundRefresh(true);
    await os.prefetch();
    assert.equal(read, 0);
  });

  it('does not keep a failure, so the brief tries the tool itself', async () => {
    let fail = true;
    const { os } = setup(at(16, 6), { execute: async () => { if (fail) throw new Error("Couldn't reach Composio"); return { messages: [] }; } });
    await os.setBackgroundRefresh(true);
    assert.equal(await os.prefetch(), 0);
    fail = false;
    const brief = await os.generateBrief('morning');
    assert.equal(brief.sources.find((s) => s.toolkit === 'gmail')!.status, 'live');
  });
});

describe('the widget', () => {
  const brief = (over: Partial<Brief> = {}): Brief => ({ id: 1, kind: 'morning', trigger: 'manual', generator: 'ai', markdown: BRIEF, sources: [{ toolkit: 'gmail', name: 'Gmail', status: 'live', items: 1 }, { toolkit: 'slack', name: 'Slack', status: 'live', items: 1 }], createdAt: at(16, 8).toISOString(), ...over });

  it('shows the highest signal and the nearest promise', async () => {
    const { os } = setup();
    await os.saveGoal({ ...SHIP, text: 'Later', who: 'Sam', by: '2026-12-25' });
    await os.saveGoal(SHIP);
    assert.deepEqual(widgetFrame(brief(), (await os.goals()).open, WED), {
      headline: 'Reply to Ana about the demo', detail: 'Gmail · 92', promise: 'Show Ana a working demo', due: '2 days left', late: false,
    });
  });

  it('counts down at midnight, and stops showing a day-old signal', async () => {
    const { os } = setup();
    await os.saveGoal(SHIP);
    const frames = widgetTimeline(brief(), (await os.goals()).open, WED);
    assert.equal(frames[1]!.date.getTime(), at(17, 0).getTime());
    assert.deepEqual(frames.slice(0, 4).map((f) => f.props.due), ['2 days left', '1 day left', 'due today', '1 day overdue']);
    assert.equal(frames[1]!.props.headline, "Open OS for today's brief.");
    assert.equal(frames[3]!.props.late, true);
  });

  it('keeps a night brief through the day it is about', () => {
    const night = brief({ kind: 'night', createdAt: at(16, 22).toISOString() });
    assert.equal(widgetFrame(night, [], at(17, 9)).detail, 'Gmail · 92');
    assert.equal(widgetFrame(night, [], at(18, 9)).detail, '');
  });

  it('says so with no brief, no signals and no goals', () => {
    assert.deepEqual(widgetFrame(null, [], WED), { headline: "Open OS for today's brief.", detail: '', promise: '', due: '', late: false });
    assert.equal(widgetFrame(brief({ markdown: '# Good morning\n### Signals\nNo signals today.' }), [], WED).headline, 'No signals today.');
  });

  it('is told about a new brief, a deleted one, a goal and an erase', async () => {
    const { os, glances } = setup();
    const b = await os.generateBrief('morning');
    assert.equal(glances.at(-1)!.brief!.id, b.id);
    await os.archiveBriefs([b.id]);
    assert.equal(glances.at(-1)!.brief, null);
    await os.saveGoal(SHIP);
    assert.equal(glances.at(-1)!.goals.length, 1);
    await os.eraseEverything();
    assert.deepEqual(glances.at(-1), { brief: null, goals: [], live: null, delivered: null });
  });
});

describe('a deadline on the Lock Screen', () => {
  it('follows its goal until it is delivered', async () => {
    const { os, glances } = setup();
    const g = await os.saveGoal(SHIP);
    assert.equal((await os.setLiveGoal(g.id)).live, g.id);
    const d = (await os.addDeliverable(g.id, 'Record the walkthrough')).deliverables[0]!;
    assert.deepEqual(deadlineFrame(glances.at(-1)!.live!, at(17, 12)), { promise: 'Show Ana a working demo', when: 'Due tomorrow', whenNext: 'Due today', short: 'tomorrow', shortNext: 'today', delivered: false, done: 0, total: 1, next: 'Record the walkthrough' });
    await os.setDeliverableDone(d.id, true);
    assert.equal(deadlineFrame(glances.at(-1)!.live!, WED)!.next, '');
    await os.setDelivered(g.id, true);
    assert.equal(glances.at(-1)!.live, null);
    assert.equal((await os.goals()).live, null);
    const ending = deadlineFrame(glances.at(-1)!.delivered!, WED)!;
    assert.equal(ending.delivered, true);
    assert.equal(ending.when, 'Delivered to Ana');
    await os.setDelivered(g.id, false);
    assert.equal(glances.at(-1)!.delivered, null);
    assert.equal(glances.at(-1)!.live!.id, g.id);
  });

  it('says when it is due, and what that becomes at midnight', async () => {
    const { os } = setup();
    const g = await os.saveGoal(SHIP);
    const words = (day: number, hour: number) => { const f = deadlineFrame(g, at(day, hour))!; return [f.when, f.whenNext, f.short, f.shortNext]; };
    assert.deepEqual(words(16, 23), ['Due Fri 18 Dec', 'Due tomorrow', '2 days', 'tomorrow']);
    assert.deepEqual(words(18, 0), ['Due today', 'Was due yesterday', 'today', 'late']);
    assert.deepEqual(words(19, 9), ['Was due yesterday', 'Was due Fri 18 Dec', 'late', 'late']);
    assert.deepEqual(nextMidnight(at(31, 23)), new Date(2027, 0, 1));
  });

  it('goes when its goal is deleted', async () => {
    const { os, glances } = setup();
    const g = await os.saveGoal(SHIP);
    await os.setLiveGoal(g.id);
    await os.deleteGoal(g.id);
    assert.equal(glances.at(-1)!.live, null);
    assert.equal(glances.at(-1)!.delivered, null);
  });

  it('is offered only for today and tomorrow', async () => {
    const { os } = setup();
    const g = await os.saveGoal(SHIP);
    assert.deepEqual([16, 17, 18, 19].map((day) => canGoLive(g, at(day, 12))), [false, true, true, false]);
  });
});

describe('keeping the screen on', () => {
  it('lasts while a brief is written, and ends when one fails', async () => {
    const seen: boolean[] = [];
    const { os, model } = setup(at(16, 9), { onWriting: (on) => seen.push(on) });
    await os.generateBrief('morning');
    assert.deepEqual(seen, [true, false]);
    model.complete = async () => { throw new Error('The phone ran out of memory'); };
    await assert.rejects(os.generateBrief('morning'));
    assert.deepEqual(seen, [true, false, true, false]);
  });

  it('leaves the screen alone when tools are read in the background', async () => {
    const seen: boolean[] = [];
    const { os } = setup(at(16, 6), { onWriting: (on) => seen.push(on) });
    await os.setBackgroundRefresh(true);
    await os.prefetch();
    assert.deepEqual(seen, []);
  });

  it('never stops a brief', async () => {
    const { os } = setup(at(16, 9), { onWriting: () => { throw new Error('no screen'); } });
    assert.ok((await os.generateBrief('morning')).id);
  });
});

describe('what other apps hand over', () => {
  it('takes text and links once each, and leaves files out', () => {
    assert.equal(sharedText([{ value: ' Notes from the call ', shareType: 'text' }, { value: 'https://a.co', shareType: 'url' }, { value: 'https://a.co', shareType: 'text' }, { value: 'file:///x.png', shareType: 'image' }]), 'Notes from the call\nhttps://a.co');
    assert.equal(sharedText([]), '');
  });

  it('fits an update, without half an emoji', async () => {
    const { os } = setup();
    const text = sharedText([{ value: `${'x'.repeat(998)}😀😀`, shareType: 'text' }]);
    assert.ok(text.length <= 1000 && text.endsWith('…') && !/[\uD800-\uDBFF]…/.test(text));
    await os.addUpdate(text);
    assert.equal(withDraft('y'.repeat(999), 'more').length, 1000);
  });

  it('goes under what is already typed', () => {
    assert.equal(withDraft('Called Sam ', 'https://a.co'), 'Called Sam\nhttps://a.co');
    assert.equal(withDraft('  ', 'https://a.co'), 'https://a.co');
  });

  it('keeps when an update was said to Siri', async () => {
    const { os } = setup();
    const said = at(16, 9).toISOString();
    assert.equal((await os.addUpdate('Sent the draft', said)).createdAt, said);
  });
});

it('asks about the day in the email subject', () => assert.equal(draftSubject({ by: '2026-12-18' }), 'Does Fri 18 Dec work?'));
