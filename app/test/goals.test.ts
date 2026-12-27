import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { compactNote, createComposer, type ProgressStep } from '../src/core/compose';
import type { ComposioGateway } from '../src/core/composio';
import { createOs } from '../src/core/os';
import { parseBrief } from '../src/parseBrief';
import { memoryStore, stubModel } from './helpers';

const NOW = new Date('2026-11-06T06:00:00Z');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => mock.restoreAll());

describe('goals from before the Goals tab', () => {
  const osWith = (settings: Record<string, string>) => {
    const store = memoryStore();
    for (const [k, v] of Object.entries(settings)) store.setSetting(k, v);
    const os = createOs({ store, createGateway: () => ({}) as ComposioGateway, now: () => NOW });
    return { store, os };
  };

  it('turn OKRs into saved goals once, and briefs stop reading them', async () => {
    const { os, store } = osWith({
      goals_list: JSON.stringify(['O: Land a senior role by March\nKR1: 10 applications', 'O: Ship the beta\nKR1: 20 testers', 'O: ship the beta']),
      goals: 'O: Land a senior role by March\nKR1: 10 applications',
    });
    assert.deepEqual((await os.savedGoals()).saved, ['Land a senior role by March', 'ship the beta']);
    assert.equal(store.getSetting('goals'), null);
    assert.equal(store.getSetting('goals_list'), null);
  });

  it('turn pasted notes into one goal per line, without bullets', async () => {
    const { os } = osWith({ goals: '- Land 3 paying customers by March\n\n2. Ship the beta by December 15' });
    assert.deepEqual((await os.savedGoals()).saved, ['Land 3 paying customers by March', 'Ship the beta by December 15']);
  });

  it('keep the wishes saved for WOOP', async () => {
    const { os, store } = osWith({ woop_wishes: JSON.stringify(['Run a 10k']), goals: 'Ship the beta' });
    assert.deepEqual((await os.savedGoals()).saved, ['Run a 10k', 'Ship the beta']);
    assert.equal(store.getSetting('woop_wishes'), null);
  });

  it('can be removed one by one', async () => {
    const { os } = osWith({ goals: 'A\nB' });
    assert.deepEqual((await os.removeSavedGoal(0)).saved, ['B']);
    await assert.rejects(os.removeSavedGoal(5), /not found/);
  });

  it('can be saved for later, tidied and once each', async () => {
    const { os } = osWith({ goals: 'Run a 10k' });
    assert.deepEqual((await os.addSavedGoal('  Learn German and   pass telc B1 ')).saved, ['Run a 10k', 'Learn German and pass telc B1']);
    assert.deepEqual((await os.addSavedGoal('run a 10K')).saved, ['Run a 10k', 'Learn German and pass telc B1']);
    await assert.rejects(os.addSavedGoal('   '), /Write/);
    await assert.rejects(os.addSavedGoal('x'.repeat(121)), /under 120/);
  });

  it('keep at most 10 saved for later', async () => {
    const { os } = osWith({});
    for (let i = 1; i <= 10; i++) await os.addSavedGoal(`Goal ${i}`);
    assert.equal((await os.savedGoals()).saved.length, 10);
    await assert.rejects(os.addSavedGoal('Goal 11'), /10 saved goals/);
  });
});

describe('brief progress', () => {
  it('reports each step in plain words, ending with the brief ready', async () => {
    const store = memoryStore();
    const os = createOs({ store, createGateway: () => ({}) as ComposioGateway, now: () => NOW, localModel: () => stubModel(), createComposer: () => async (_input, progress) => { progress?.({ key: 'model', text: 'Asking m', state: 'done' }); return '# Good morning'; } });
    await os.saveGoal({ text: 'Ship the beta', who: 'Ana', what: 'show you a demo', by: '2026-11-20' });
    await os.selectToolkits(['hackernews', 'gmail']);
    const steps: ProgressStep[] = [];
    await os.generateBrief('evening', false, (s) => steps.push(s));
    const last = new Map(steps.map((s) => [s.key, s]));
    assert.match(last.get('goals')!.text, /Read 1 goal and 0 updates/);
    assert.match(last.get('tool:gmail')!.text, /evening briefs don't pull/);
    assert.equal(last.get('model')!.state, 'done');
    assert.deepEqual(steps.at(-1), { key: 'finish', text: 'Brief ready', state: 'done' });
  });


});

describe('focus in older briefs', () => {
  it('drops triage and unaligned items the model puts in Focus anyway', () => {
    const parsed = parseBrief([
      '# Good morning', '### Focus',
      '- [Gmail] Check direct recruiter replies → stay responsive | Goal: Land a role (KR2)',
      '- [Gmail] Reply to Sam at Acme with your March start date → final round | Goal: Land a role (KR2)',
      '- [Slack] Plan the offsite → team asked [UNALIGNED]',
      '### Signals', 'No signals today.',
    ].join('\n'));
    assert.deepEqual(parsed.focusItems.map((f) => f.headline), ['Reply to Sam at Acme with your March start date']);
  });
});

describe('note for next brief', () => {
  it('reaches the next prompt as one short line', () => {
    assert.equal(compactNote('- **Reply** to Sam\n- Carry: beta blockers\n\n1. Drop: offsite'), 'Reply to Sam; Carry: beta blockers; Drop: offsite');
    assert.equal(compactNote('Nothing to carry over.'), null);
    const long = compactNote('word '.repeat(200))!;
    assert.ok(long.length <= 601 && long.endsWith('…'));
  });

  it('asks for a terse note that carries progress', async () => {
    const model = stubModel();
    await createComposer({ model })({ kind: 'night', date: 'd', timezone: 'UTC', goals: '', previousNote: null, updates: [], sources: [], facts: {} });
    const system = model.prompts[0]!;
    assert.ok(system.includes('Under 80 words, terse fragments'));
    assert.ok(system.includes('the progress made on each goal, and what to check first'));
    assert.ok(system.includes('use its progress as goal evidence'));
  });
});
