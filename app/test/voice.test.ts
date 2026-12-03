import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OpenRouterError } from '../src/core/compose';
import { createOs, OsError } from '../src/core/os';
import {
  appendDictation, cleanTranscript, describeSpeechError, isPhononVoice, isVoiceLanguage, PHONON_MODEL, PHONON_VOICES, phononSpeaks, speechText, synthesize, ttsModelName, toWhisperPcm, TTS_MAX_CHARS, TTS_MODELS, VOICE_LANGUAGES,
  WHISPER_MODELS, whisperModelUrl,
} from '../src/core/voice';
import { memoryStore } from './helpers';

const pcm = (...samples: number[]) => new Int16Array(samples).buffer;
const samples = (buffer: ArrayBuffer) => [...new Int16Array(buffer)];

describe('toWhisperPcm', () => {
  it('joins 16 kHz mono chunks as they are', () => {
    assert.deepEqual(samples(toWhisperPcm([pcm(1, 2), pcm(3), pcm(4, 5)], 16_000)), [1, 2, 3, 4, 5]);
  });

  it('averages stereo into mono, even when a frame spans two chunks', () => {
    assert.deepEqual(samples(toWhisperPcm([pcm(100, 300, 10), pcm(30)], 16_000, 2)), [200, 20]);
  });

  it('brings 48 kHz down to 16 kHz', () => {
    const input = pcm(...Array.from({ length: 48 }, (_, i) => i * 3));
    const out = samples(toWhisperPcm([input], 48_000));
    assert.equal(out.length, 16);
    assert.deepEqual(out.slice(0, 4), [0, 9, 18, 27]);
  });

  it('brings 8 kHz up to 16 kHz by interpolating', () => {
    assert.deepEqual(samples(toWhisperPcm([pcm(0, 100, 200)], 8_000)), [0, 50, 100, 150, 200, 200]);
  });

  it('ignores a stray odd byte and copes with no audio', () => {
    const odd = new Uint8Array([1, 0, 9]).buffer;
    assert.deepEqual(samples(toWhisperPcm([odd], 16_000)), [1]);
    assert.equal(toWhisperPcm([], 44_100).byteLength, 0);
  });
});

describe('transcripts', () => {
  it("drops Whisper's markers for silence and noise", () => {
    assert.equal(cleanTranscript(' [BLANK_AUDIO] '), '');
    assert.equal(cleanTranscript('(wind blowing) Sent the  proposal *cough* to Sam. [MUSIC]'), 'Sent the proposal to Sam.');
  });

  it('adds dictated words after what is already typed', () => {
    assert.equal(appendDictation('', ' Fixed the login bug. '), 'Fixed the login bug.');
    assert.equal(appendDictation('Sent the proposal.  ', 'Fixed the bug.'), 'Sent the proposal. Fixed the bug.');
    assert.equal(appendDictation('Kept', '[BLANK_AUDIO]'), 'Kept');
    assert.equal(appendDictation('abc', 'defgh', 6), 'abc de');
  });
});

describe('settings values', () => {
  it('knows its languages and models', () => {
    assert.equal(VOICE_LANGUAGES[0][0], 'auto');
    assert.ok(isVoiceLanguage('tr'));
    assert.ok(!isVoiceLanguage('xx'));
    assert.equal(whisperModelUrl('base'), 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin');
    // Multilingual models only, so every language in the list works.
    for (const m of Object.values(WHISPER_MODELS)) assert.ok(!m.file.includes('.en'));
  });
});

describe('Phonon', () => {
  it('downloads the Core ML bundle from the release the native module is built from', () => {
    assert.equal(PHONON_MODEL.url, 'https://github.com/gradium-ai/xn-ptts/releases/download/v0.8.0/phonon-31m-en-coreml.zip');
  });

  it('offers everyday voices only, the default first', () => {
    assert.equal(PHONON_VOICES[0][0], 'default');
    assert.ok(isPhononVoice('Hugh'));
    assert.ok(!isPhononVoice('Azgorath'));
  });

  it('reads English, and leaves other languages to the phone', () => {
    assert.ok(phononSpeaks('auto'));
    assert.ok(phononSpeaks('en'));
    assert.ok(!phononSpeaks('tr'));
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
    const text = speechText(long);
    assert.ok(text.length <= TTS_MAX_CHARS);
    assert.ok(text.endsWith('.'));
  });
});

/** Answers each request with the next response in `replies`, and records what was asked. */
function fakeFetch(replies: Array<() => Response>) {
  const calls: Array<{ url: string; body: Record<string, unknown>; auth: string }> = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), auth: (init.headers as Record<string, string>).Authorization! });
    const next = replies.shift();
    if (!next) throw new Error('unexpected request');
    return next();
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}
const mp3 = () => new Response(new Uint8Array([0xff, 0xfb, 0x90]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
const fail = (status: number, message: string) => () => new Response(JSON.stringify({ error: { code: status, message } }), { status, headers: { 'content-type': 'application/json' } });

describe('synthesize', () => {
  it('asks the best free model first, for MP3, from providers that keep nothing', async () => {
    const { fetcher, calls } = fakeFetch([mp3]);
    const speech = await synthesize('sk-or-test', 'Hello there.', fetcher);
    assert.equal(speech.model, TTS_MODELS[0]);
    assert.equal(speech.audio.byteLength, 3);
    assert.equal(calls[0]!.url, 'https://openrouter.ai/api/v1/audio/speech');
    assert.equal(calls[0]!.auth, 'Bearer sk-or-test');
    assert.deepEqual(calls[0]!.body, { model: 'fish-audio/s3-pro:free', input: 'Hello there.', response_format: 'mp3', provider: { data_collection: 'deny' } });
  });

  it('falls back to the next free model when the first is busy or unavailable', async () => {
    const { fetcher, calls } = fakeFetch([fail(429, 'Rate limit exceeded'), mp3]);
    const speech = await synthesize('k', 'Hi.', fetcher);
    assert.equal(speech.model, TTS_MODELS[1]);
    assert.deepEqual(calls.map((c) => c.body.model), [...TTS_MODELS]);
  });

  it("stops at a rejected key, since every model would say the same", async () => {
    const { fetcher, calls } = fakeFetch([fail(401, 'User not found')]);
    await assert.rejects(synthesize('k', 'Hi.', fetcher), (e) => e instanceof OpenRouterError && e.status === 401);
    assert.equal(calls.length, 1);
  });

  it('treats a JSON answer with status 200 as an error, not audio', async () => {
    const ok = () => new Response(JSON.stringify({ error: { code: 404, message: 'No endpoints found matching your data policy' } }), { status: 200, headers: { 'content-type': 'application/json' } });
    const { fetcher } = fakeFetch([ok, ok]);
    await assert.rejects(synthesize('k', 'Hi.', fetcher), (e) => e instanceof OpenRouterError && e.status === 404);
  });

  it('says why in a few words', () => {
    assert.equal(describeSpeechError(new OpenRouterError(429, 'x')), 'the free voice models are busy');
    assert.equal(describeSpeechError(new OpenRouterError(404, 'No endpoints found matching your data policy')), 'no free voice model is available without logging what it reads');
    assert.equal(describeSpeechError(new Error('Add an OpenRouter key to use the free voices')), "there's no OpenRouter key yet");
  });

  it('names the models as people would say them', () => {
    assert.equal(ttsModelName(TTS_MODELS[0]), 'Fish Audio S3 Pro');
    assert.equal(ttsModelName('acme/voice-2:free'), 'voice-2');
  });
});

describe('os voice settings', () => {
  const NOW = new Date('2026-12-03T08:00:00Z');
  const make = (synth?: (key: string, text: string) => Promise<{ audio: ArrayBuffer; model: string }>) => {
    const store = memoryStore();
    const os = createOs({ store, createGateway: () => { throw new Error('no gateway'); }, now: () => NOW, ...(synth ? { synthesize: synth } : {}) });
    return { store, os };
  };

  it('starts on auto-detect, the base model and Phonon, and saves changes', async () => {
    const { os } = make();
    assert.deepEqual((await os.status()).voice, { language: 'auto', whisperModel: 'base', speechVoice: 'phonon', phononVoice: 'default' });
    await os.saveVoice({ language: 'tr', whisperModel: 'small' });
    await os.saveVoice({ speechVoice: 'device', phononVoice: 'Maeve' });
    assert.deepEqual((await os.status()).voice, { language: 'tr', whisperModel: 'small', speechVoice: 'device', phononVoice: 'Maeve' });
  });

  it('refuses unknown values and keeps what was saved', async () => {
    const { os } = make();
    await os.saveVoice({ language: 'de' });
    await assert.rejects(os.saveVoice({ language: 'klingon' as never }), OsError);
    await assert.rejects(os.saveVoice({ whisperModel: 'large' as never }), OsError);
    await assert.rejects(os.saveVoice({ speechVoice: 'radio' as never }), OsError);
    await assert.rejects(os.saveVoice({ phononVoice: 'Grub the Ogre' as never }), OsError);
    assert.equal((await os.status()).voice?.language, 'de');
  });

  it('falls back to defaults when a saved value is no longer known', async () => {
    const { os, store } = make();
    store.setSetting('voice_language', 'xx');
    store.setSetting('whisper_model', 'medium');
    store.setSetting('phonon_voice', 'Nobody');
    assert.deepEqual((await os.status()).voice, { language: 'auto', whisperModel: 'base', speechVoice: 'phonon', phononVoice: 'default' });
  });

  it('reads a brief as plain text with the saved OpenRouter key', async () => {
    const seen: string[] = [];
    const { os, store } = make(async (key, text) => {
      seen.push(key, text);
      return { audio: new ArrayBuffer(4), model: TTS_MODELS[0] };
    });
    await assert.rejects(os.speak('# Hi'), /OpenRouter key/);
    store.setSecret('openrouter', 'sk-or-saved');
    const speech = await os.speak('# Good morning\n\n- **Ship** it');
    assert.equal(speech.model, TTS_MODELS[0]);
    assert.deepEqual(seen, ['sk-or-saved', 'Good morning.\nShip it.']);
    await assert.rejects(os.speak('---'), /nothing to read/);
  });
});
