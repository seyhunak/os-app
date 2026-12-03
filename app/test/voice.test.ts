import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createOs, OsError } from '../src/core/os';
import { isPhononVoice, PHONON_MODEL, PHONON_VOICES, speechText } from '../src/core/voice';
import { memoryStore } from './helpers';

describe('Phonon', () => {
  it('downloads the Core ML bundle from the release the native module is built from', () => {
    assert.equal(PHONON_MODEL.url, 'https://github.com/gradium-ai/xn-ptts/releases/download/v0.8.0/phonon-31m-en-coreml.zip');
  });

  it('offers everyday voices only, the default first', () => {
    assert.equal(PHONON_VOICES[0][0], 'default');
    assert.ok(isPhononVoice('Hugh'));
    assert.ok(!isPhononVoice('Azgorath'));
  });


});

describe('speechText', () => {
  it('reads a brief without its markdown, links, emoji or scores', () => {
    const text = speechText([
      '# Good morning',
      '',
      '> Written by a backup model.',
      '',
      '## Focus',
      '- 🔥 [Gmail] Invoice question from Pat → Reply with the figures | Goal: Get paid on time | Score: 81',
      '1. **Ship** the [release notes](https://example.com/notes)',
      '---',
      '```',
      'code',
      '```',
    ].join('\n'));
    assert.equal(text, [
      'Good morning.',
      'Written by a backup model.',
      'Focus.',
      'Gmail: Invoice question from Pat: Reply with the figures. Goal: Get paid on time.',
      'Ship the release notes.',
    ].join('\n'));
  });

  it('cuts a long brief at a sentence', () => {
    const long = Array.from({ length: 400 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
    const text = speechText(long, 4_000);
    assert.ok(text.length <= 4_000);
    assert.ok(text.endsWith('.'));
  });
});

describe('os voice settings', () => {
  const NOW = new Date('2026-12-03T08:00:00Z');
  const make = () => {
    const store = memoryStore();
    const os = createOs({ store, createGateway: () => { throw new Error('no gateway'); }, now: () => NOW });
    return { store, os };
  };

  it('starts on the default Phonon voice, and saves a change', async () => {
    const { os } = make();
    assert.deepEqual((await os.status()).voice, { phononVoice: 'default' });
    await os.saveVoice({ phononVoice: 'Maeve' });
    assert.deepEqual((await os.status()).voice, { phononVoice: 'Maeve' });
  });

  it('refuses an unknown voice, and falls back to the default for one no longer known', async () => {
    const { os, store } = make();
    await assert.rejects(os.saveVoice({ phononVoice: 'Grub the Ogre' as never }), OsError);
    store.setSetting('phonon_voice', 'Nobody');
    assert.deepEqual((await os.status()).voice, { phononVoice: 'default' });
  });
});
