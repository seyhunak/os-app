import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { composioState, modelState } from '../src/settingsSummary';

describe('settings sections', () => {
  it('collapses Composio once a key is saved', () => {
    assert.deepEqual(composioState({ composio: 'saved' }), { configured: true, summary: 'Composio connected' });
    assert.deepEqual(composioState({ composio: null }), { configured: false, summary: 'Composio key needed' });
  });

  it('collapses the model once it is on the phone, and names its size until then', () => {
    const model = { id: 'gemma3:4b', name: 'Gemma 3 4B', bytes: 2_499_012_288 };
    assert.deepEqual(modelState({ model: { ...model, installed: true } }), { configured: true, summary: 'Gemma 3 4B · on this phone' });
    assert.deepEqual(modelState({ model: { ...model, installed: false } }), { configured: false, summary: 'Gemma 3 4B to download · 2.5 GB' });
  });
});
