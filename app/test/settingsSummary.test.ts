import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { composioState, modelState } from '../src/settingsSummary';

describe('settings sections', () => {
  it('collapses Composio once a key is saved', () => {
    assert.deepEqual(composioState({ composio: 'saved' }), { configured: true, summary: 'Composio connected' });
    assert.deepEqual(composioState({ composio: null }), { configured: false, summary: 'Composio key needed' });
  });

  it('collapses the model once it is on the phone, and names its size until then', () => {
    const model = { id: 'qwen3.5:4b', name: 'Qwen 3.5 4B', bytes: 2_648_593_216 };
    assert.deepEqual(modelState({ thinking: true, model: { ...model, installed: true } }), { configured: true, summary: 'Qwen 3.5 4B · thinking on' });
    assert.equal(modelState({ thinking: false, model: { ...model, installed: true } }).summary, 'Qwen 3.5 4B · thinking off');
    assert.deepEqual(modelState({ thinking: true, model: { ...model, installed: false } }), { configured: false, summary: 'Qwen 3.5 4B to download · 2.6 GB' });
  });
});
