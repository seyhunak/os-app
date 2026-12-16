import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dayWindow, toolkitBySlug, type PhoneToolkit } from '../src/core/collectors';
import type { ComposioGateway } from '../src/core/composio';
import type { BriefInput } from '../src/core/compose';
import { SOURCES_MARKER } from '../src/core/compose';
import type { PhoneAccess, PhoneData, PhoneEvent, PhoneReminder, PhoneSource } from '../src/core/phone';
import { createOs } from '../src/core/os';
import { firstOfEach, movedTo } from '../src/core/phone';
import { memoryStore, stubModel } from './helpers';

// A Friday morning, 06:00 UTC.
const NOW = new Date('2026-11-06T06:00:00Z');

function fakePhone(options: { access?: Partial<Record<PhoneSource, PhoneAccess>>; afterAsking?: PhoneAccess; events?: PhoneEvent[]; reminders?: PhoneReminder[]; ios?: boolean } = {}) {
  const access: Record<PhoneSource, PhoneAccess> = { calendar: 'undetermined', reminders: 'undetermined', ...options.access };
  const asked: PhoneSource[] = [];
  const phone: PhoneData = {
    supports: () => options.ios !== false,
    access: async (source) => access[source],
    requestAccess: async (source) => {
      asked.push(source);
      if (access[source] === 'undetermined') access[source] = options.afterAsking ?? 'granted';
      return access[source];
    },
    events: async () => options.events ?? [],
    reminders: async () => options.reminders ?? [],
  };
  return { phone, asked };
}

const event = (title: string, start: string, more: Partial<PhoneEvent> = {}): PhoneEvent => ({
  title, start, end: start, allDay: false, calendar: 'Work', location: '', attendees: [], ...more,
});
const reminder = (title: string, due: string | null, more: Partial<PhoneReminder> = {}): PhoneReminder => ({
  title, due, allDay: false, list: 'Inbox', notes: '', ...more,
});

const calendar = toolkitBySlug('apple_calendar') as PhoneToolkit;
const reminders = toolkitBySlug('apple_reminders') as PhoneToolkit;

describe('Apple Calendar', () => {
  it('reads today and tomorrow in order, with names and no empty fields', async () => {
    const { phone } = fakePhone({
      events: [
        event('Board prep', '2026-11-07T10:00:00.000Z', { attendees: ['Pat', 'Sam'], location: 'Room 4' }),
        event('Standup', '2026-11-06T09:00:00.000Z'),
        event('Offsite', '2026-11-06T00:00:00.000Z', { allDay: true, calendar: 'Home' }),
      ],
    });
    const items = await calendar.collect(phone, NOW, 'UTC');
    assert.deepEqual(items, [
      { calendar: 'Home', title: 'Offsite', start: '2026-11-06T00:00:00.000Z', end: '2026-11-06T00:00:00.000Z', allDay: true, attendees: [] },
      { calendar: 'Work', title: 'Standup', start: '2026-11-06T09:00:00.000Z', end: '2026-11-06T09:00:00.000Z', attendees: [] },
      { calendar: 'Work', title: 'Board prep', start: '2026-11-07T10:00:00.000Z', end: '2026-11-07T10:00:00.000Z', location: 'Room 4', attendees: ['Pat', 'Sam'] },
    ]);
    assert.match(calendar.summarize(items as Array<Record<string, unknown>>, 'UTC'), /^3 meetings: Offsite \(Fri\); Standup \(Fri\); Board prep \(Sat\) with Pat and Sam\.$/);
    // A brief keeps its own day: today, or tomorrow at night.
    assert.deepEqual((calendar.keep!(items, NOW, 'UTC') as Array<{ title: string }>).map((e) => e.title), ['Offsite', 'Standup']);
    assert.deepEqual((calendar.keep!(items, NOW, 'UTC', dayWindow(NOW, 'UTC', 1)) as Array<{ title: string }>).map((e) => e.title), ['Board prep']);
  });

  it('asks for today and tomorrow, from midnight to midnight', async () => {
    let range: [Date, Date] | null = null;
    const { phone } = fakePhone();
    phone.events = async (start, end) => { range = [start, end]; return []; };
    await calendar.collect(phone, NOW, 'UTC');
    assert.deepEqual(range, [new Date('2026-11-06T00:00:00Z'), new Date('2026-11-08T00:00:00Z')]);
  });
});

describe('Apple Reminders', () => {
  it('keeps only reminders due by tomorrow, in local time, and marks what is overdue', async () => {
    const { phone } = fakePhone({
      reminders: [
        reminder('Someday', null),
        reminder('Call the bank', '2026-11-07T14:30:00.000Z', { notes: 'Ask about fees', list: 'Errands' }),
        reminder('Next week', '2026-11-12T14:30:00.000Z'),
        reminder('Renew passport', '2026-11-05T00:00:00.000Z', { allDay: true }),
        reminder('   ', '2026-11-06T00:00:00.000Z'),
      ],
    });
    const items = await reminders.collect(phone, NOW, 'Europe/Istanbul');
    assert.deepEqual(items, [
      { task: 'Renew passport', due: '2026-11-05', list: 'Inbox', overdue: true },
      { task: 'Call the bank', due: '2026-11-07 17:30', list: 'Errands', notes: 'Ask about fees' },
    ]);
    assert.equal(reminders.summarize(items as Array<Record<string, unknown>>, 'UTC'), '2 open tasks, 2 with a due date. Next due: Renew passport on 2026-11-05.');
    // Today's brief keeps what's due today or overdue; tomorrow's adds what's due tomorrow.
    assert.deepEqual((reminders.keep!(items, NOW, 'Europe/Istanbul') as Array<{ task: string }>).map((r) => r.task), ['Renew passport']);
    assert.deepEqual((reminders.keep!(items, NOW, 'Europe/Istanbul', dayWindow(NOW, 'Europe/Istanbul', 1)) as Array<{ task: string }>).map((r) => r.task), ['Renew passport', 'Call the bank']);
  });

  it("doesn't call a reminder due today overdue", async () => {
    const { phone } = fakePhone({ reminders: [reminder('Pay rent', '2026-11-06T00:00:00.000Z', { allDay: true })] });
    assert.deepEqual(await reminders.collect(phone, NOW, 'UTC'), [{ task: 'Pay rent', due: '2026-11-06', list: 'Inbox' }]);
  });
});

describe('what OS added itself', () => {
  it('is left out of both Apple tools, and other links are not', async () => {
    const { phone } = fakePhone({
      events: [event('Show Ana a demo', '2026-11-06T00:00:00.000Z', { url: 'os://goal/abc' }), event('Standup', '2026-11-06T09:00:00.000Z', { url: 'https://zoom.us/j/1' })],
      reminders: [reminder('Record the demo', '2026-11-06T00:00:00.000Z', { url: 'os://deliverable/abc' }), reminder('Pay rent', '2026-11-06T00:00:00.000Z', { url: null })],
    });
    assert.deepEqual((await calendar.collect(phone, NOW, 'UTC') as Array<{ title: string }>).map((e) => e.title), ['Standup']);
    assert.deepEqual((await reminders.collect(phone, NOW, 'UTC') as Array<{ task: string }>).map((r) => r.task), ['Pay rent']);
  });
});

describe('tools on the phone', () => {
  const noComposio = () => { throw new Error('Composio should not be called'); };
  const setup = (phone?: PhoneData) => {
    let input: BriefInput | null = null;
    const store = memoryStore();
    const os = createOs({
      store,
      createGateway: () => ({ listActiveAccounts: noComposio, execute: noComposio, proxy: noComposio }) as unknown as ComposioGateway,
      ...(phone ? { phone } : {}),
      now: () => NOW,
      localModel: () => stubModel(),
      createComposer: () => async (i) => { input = i; return `# Good morning\n### Sources\n${SOURCES_MARKER}`; },
    });
    return { os, store, input: () => input! };
  };

  it('are offered next to the Composio tools, and allowing one asks the phone', async () => {
    const { phone, asked } = fakePhone();
    const { os } = setup(phone);
    const before = (await os.toolkits()).toolkits.find((t) => t.slug === 'apple_calendar')!;
    assert.deepEqual([before.onPhone, before.access, before.accounts, before.noAuth], [true, 'undetermined', 0, false]);
    assert.ok((await os.toolkits()).toolkits.some((t) => t.slug === 'gmail'));

    assert.deepEqual(await os.connectToolkit('apple_calendar'), { redirectUrl: null, access: 'granted' });
    assert.deepEqual(asked, ['calendar']);
    const after = (await os.toolkits()).toolkits.find((t) => t.slug === 'apple_calendar')!;
    assert.deepEqual([after.access, after.accounts], ['granted', 1]);
  });

  it("aren't offered where the phone doesn't have them", async () => {
    const { phone } = fakePhone({ ios: false });
    const slugs = (await setup(phone).os.toolkits()).toolkits.map((t) => t.slug);
    assert.ok(!slugs.includes('apple_calendar') && !slugs.includes('apple_reminders'));
    assert.ok(!(await setup().os.toolkits()).toolkits.some((t) => t.slug === 'apple_reminders'));
  });

  it('are read fresh for every brief, with no Composio key, even at night', async () => {
    const { phone } = fakePhone({
      access: { calendar: 'granted', reminders: 'granted' },
      events: [event('Standup', '2026-11-06T09:00:00.000Z'), event('Board prep', '2026-11-07T09:00:00.000Z')],
      reminders: [reminder('Send invoice', '2026-11-06T00:00:00.000Z', { allDay: true }), reminder('Someday', null)],
    });
    const { os, input } = setup(phone);
    await os.selectToolkits(['apple_calendar', 'apple_reminders']);
    for (const kind of ['morning', 'night'] as const) {
      const brief = await os.generateBrief(kind);
      assert.deepEqual(brief.sources.map((s) => [s.toolkit, s.status, s.items]), [['apple_calendar', 'live', 1], ['apple_reminders', 'live', 1]]);
      assert.deepEqual(input().facts.apple_reminders, [{ task: 'Send invoice', due: '2026-11-06', list: 'Inbox' }]);
      // Each brief reads its own day: today's standup in the morning, tomorrow's board prep at night.
      assert.deepEqual((input().facts.apple_calendar as Array<{ title: string }>).map((e) => e.title), [kind === 'night' ? 'Board prep' : 'Standup']);
    }
  });

  it('are skipped, with the reason, until the phone allows them', async () => {
    const { phone } = fakePhone({ access: { calendar: 'denied' } });
    const { os } = setup(phone);
    await os.selectToolkits(['apple_calendar']);
    const [source] = (await os.generateBrief('morning')).sources;
    assert.deepEqual([source!.status, source!.detail], ['not_connected', 'allow access to it in Settings']);
  });

  it('report a phone that fails to read as an error, not a crash', async () => {
    const { phone } = fakePhone({ access: { reminders: 'granted' } });
    phone.reminders = async () => { throw new Error('EventKit is busy'); };
    const { os } = setup(phone);
    await os.selectToolkits(['apple_reminders']);
    const [source] = (await os.generateBrief('morning')).sources;
    assert.deepEqual([source!.status, source!.detail], ['error', 'EventKit is busy']);
  });
});

describe('changing what is in Calendar', () => {
  it('moves a date by whole days, keeping its time, as text EventKit accepts', () => {
    const at = new Date(2026, 11, 18, 15, 30);
    assert.equal(movedTo(at, '2026-12-21'), new Date(2026, 11, 21, 15, 30).toISOString());
    // Across a clock change the time on the clock stays.
    assert.equal(movedTo(new Date(2026, 2, 27, 9, 0).toISOString(), '2026-03-30'), new Date(2026, 2, 30, 9, 0).toISOString());
  });

  it('takes the first of a repeating event', () => {
    assert.deepEqual(firstOfEach([{ id: 'a', n: 1 }, { id: 'b', n: 2 }, { id: 'a', n: 3 }]).map((e) => e.n), [1, 2]);
  });
});
