import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Source } from '../src/api';
import { parseBrief } from '../src/parseBrief';
import { onScreen, signalNoise } from '../src/todayLayout';

const BRIEF = `# Good morning
### Grounding
- [Goals] The demo is due Friday → little time | Goal: A builder
### Signals
- 🔥 [Gmail] Sam needs the pricing page → Send it today | Goal: A builder | Score: 92
- ⚡ [slack] The team asked about the crash → Answer | Goal: A builder | Score: 70
- ⚡ [Carrier pigeon] A note arrived → Read it | Goal: A builder | Score: 61
### Left Out
- [Gmail] Newsletter → 12 | Not for a goal
- [<Gmail>] Receipt → 8 | Nothing to do
- [Hacker News] A launch → 20 | Can wait
### Sources
- **Gmail:** 3 emails
### Note for Next Brief
Check Sam`;

const source = (toolkit: string, name: string, over: Partial<Source> = {}): Source => ({ toolkit, name, status: 'live', items: 1, summary: `${name} summary`, ...over });
const SOURCES = [source('gmail', 'Gmail'), source('slack', 'Slack'), source('hackernews', 'Hacker News'), source('linear', 'Linear', { status: 'error', items: 0, summary: '', detail: 'timed out' }), source('notion', 'Notion', { status: 'not_connected', items: 0, summary: '' })];
const ALL = ['gmail', 'slack', 'hackernews', 'linear', 'notion'];
const parsed = parseBrief(BRIEF, SOURCES.map((s) => s.name));

describe('signal vs noise', () => {
  it('reads a brief that has only these sections', () => {
    assert.equal(parsed.structured, true);
    assert.deepEqual([parsed.priorities.length, parsed.noise.length], [3, 3]);
  });

  it('counts each selected tool, says what is wrong with one not read, and keeps unknown tools under All', () => {
    const all = signalNoise(parsed, SOURCES, ALL, null);
    assert.deepEqual(all.tools.map((t) => [t.name, t.signals, t.noise, t.problem]), [
      ['Gmail', 1, 2, null], ['Slack', 1, 0, null], ['Hacker News', 0, 1, null], ['Linear', 0, 0, "couldn't be read: timed out"], ['Notion', 0, 0, 'not connected'],
    ]);
    assert.deepEqual(all.total, { signals: 3, noise: 3 });
    assert.deepEqual(all.signals.map((s) => s.source), ['Gmail', 'Slack', 'Carrier pigeon']);
    assert.equal(all.noise[1]!.source, 'Gmail');
    assert.equal(all.tools[0]!.summary, 'Gmail summary');
  });

  it('narrows to one tool, and keeps the counts for All', () => {
    const one = signalNoise(parsed, SOURCES, ALL, 'gmail');
    assert.deepEqual([one.signals.map((s) => s.score), one.noise.length, one.total, one.tools.length], [[92], 2, { signals: 3, noise: 3 }, 5]);
  });

  it('leaves out everything from a tool deselected since', () => {
    const some = signalNoise(parsed, SOURCES, ['slack', 'hackernews'], null);
    assert.deepEqual(some.tools.map((t) => t.name), ['Slack', 'Hacker News']);
    assert.deepEqual(some.total, { signals: 2, noise: 1 });
    assert.ok(some.signals.every((s) => s.source !== 'Gmail'));
  });

  it('adds a tool an older brief named without listing it as a source', () => {
    assert.deepEqual(signalNoise(parsed, [], ['gmail'], null).tools.map((t) => [t.name, t.signals, t.noise]), [['Gmail', 1, 2]]);
  });

  it("shows an older brief's items in place of a summary", () => {
    const old = [source('gmail', 'Gmail', { summary: undefined, contents: ['a', 'b'], items: 4 })];
    assert.equal(signalNoise(parsed, old, ['gmail'], null).tools[0]!.summary, 'a; b; and 2 more');
  });
});

describe('what is read aloud', () => {
  it('is what the page shows', () => {
    const heard = onScreen(BRIEF.replace('### Signals', '### Focus\n- Ship it\n### Day Plan\n- 07:00–08:00 | Low | Wake\n### Goal Progress\n- 🟢 A builder\n### Signals'));
    assert.deepEqual([...heard.matchAll(/^#+ (.+)$/gm)].map((m) => m[1]), ['Good morning', 'Signals', 'Left Out', 'Sources']);
    assert.ok(!heard.includes('Check Sam') && !heard.includes('Wake') && heard.includes('pricing page'));
  });
});
