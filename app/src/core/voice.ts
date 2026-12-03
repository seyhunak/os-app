import { OpenRouterError, timeoutSignal } from './compose';
import { OPENROUTER_URL } from './models';

/**
 * Voice: speech to text runs Whisper on this phone, so what you say never leaves it. Reading a
 * brief aloud uses Phonon on this phone, a free text-to-speech model through OpenRouter, or the
 * phone's own voice.
 * This file has no React Native imports, so the tests run it as is.
 */

/** Languages Whisper hears well, by its own codes. 'auto' lets Whisper work it out. */
export const VOICE_LANGUAGES = [
  ['auto', 'Detect'],
  ['en', 'English'],
  ['es', 'Español'],
  ['fr', 'Français'],
  ['de', 'Deutsch'],
  ['it', 'Italiano'],
  ['pt', 'Português'],
  ['nl', 'Nederlands'],
  ['sv', 'Svenska'],
  ['pl', 'Polski'],
  ['tr', 'Türkçe'],
  ['el', 'Ελληνικά'],
  ['ru', 'Русский'],
  ['uk', 'Українська'],
  ['ar', 'العربية'],
  ['he', 'עברית'],
  ['hi', 'हिन्दी'],
  ['id', 'Bahasa Indonesia'],
  ['vi', 'Tiếng Việt'],
  ['ja', '日本語'],
  ['ko', '한국어'],
  ['zh', '中文'],
] as const;
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number][0];
export const DEFAULT_VOICE_LANGUAGE: VoiceLanguage = 'auto';
export const isVoiceLanguage = (value: unknown): value is VoiceLanguage => VOICE_LANGUAGES.some(([code]) => code === value);
export const voiceLanguageName = (code: VoiceLanguage) => VOICE_LANGUAGES.find(([c]) => c === code)![1];

/**
 * Multilingual Whisper models, 5-bit quantized, from whisper.cpp's own Hugging Face repo. Bigger
 * hears better and takes longer. English-only (.en) models are left out so every language works.
 */
export const WHISPER_MODELS = {
  tiny: { file: 'ggml-tiny-q5_1.bin', bytes: 32_152_673, label: 'Tiny', note: 'Fastest. Fine for short, clear English.' },
  base: { file: 'ggml-base-q5_1.bin', bytes: 59_707_625, label: 'Base', note: 'Quick, and good in most languages.' },
  small: { file: 'ggml-small-q5_1.bin', bytes: 190_085_487, label: 'Small', note: 'Most accurate, a few seconds slower. Best for other languages and accents.' },
} as const;
export type WhisperModel = keyof typeof WHISPER_MODELS;
export const WHISPER_MODEL_IDS = Object.keys(WHISPER_MODELS) as WhisperModel[];
export const DEFAULT_WHISPER_MODEL: WhisperModel = 'base';
export const isWhisperModel = (value: unknown): value is WhisperModel => typeof value === 'string' && value in WHISPER_MODELS;
export const whisperModelUrl = (model: WhisperModel) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${WHISPER_MODELS[model].file}`;
export const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

/** Whisper takes 16 kHz mono audio. */
export const WHISPER_RATE = 16_000;
/** Whisper hears 30 seconds at a time, so a dictation is capped at two minutes to stay quick. */
export const MAX_DICTATION_SECONDS = 120;

/**
 * Joins 16-bit PCM buffers from the mic into one 16 kHz mono buffer for Whisper. The phone may
 * deliver another rate or stereo, whatever was asked for, so channels are averaged and the rate is
 * converted by linear interpolation.
 */
export function toWhisperPcm(chunks: ArrayBuffer[], sampleRate: number, channels = 1): ArrayBuffer {
  const total = chunks.reduce((n, c) => n + Math.floor(c.byteLength / 2), 0);
  const frames = Math.floor(total / channels);
  const mono = new Float32Array(frames);
  let sample = 0;
  for (const chunk of chunks) {
    const view = new DataView(chunk, 0, chunk.byteLength - (chunk.byteLength % 2));
    for (let i = 0; i < view.byteLength; i += 2, sample++) {
      const frame = Math.floor(sample / channels);
      if (frame < frames) mono[frame]! += view.getInt16(i, true) / channels;
    }
  }
  const length = sampleRate === WHISPER_RATE ? frames : Math.floor((frames * WHISPER_RATE) / sampleRate);
  const out = new Int16Array(length);
  const step = sampleRate / WHISPER_RATE;
  for (let i = 0; i < length; i++) {
    const at = i * step;
    const left = Math.floor(at);
    const right = Math.min(left + 1, frames - 1);
    const value = mono[left]! + (mono[right]! - mono[left]!) * (at - left);
    out[i] = Math.max(-32768, Math.min(32767, Math.round(value)));
  }
  return out.buffer;
}

/** Whisper marks silence and noise in brackets, such as "[BLANK_AUDIO]" or "(wind blowing)". */
export function cleanTranscript(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Adds dictated words to what's already in a field, with one space between. */
export function appendDictation(current: string, spoken: string, max = Infinity): string {
  const words = cleanTranscript(spoken);
  if (!words) return current;
  const joined = current.trim() ? `${current.replace(/\s+$/, '')} ${words}` : words;
  return joined.slice(0, max);
}

/**
 * Free text-to-speech models on OpenRouter, best first. Fish Audio S3 Pro is the newest and most
 * natural, reads many languages without being told which, returns MP3 and needs no voice name.
 * S2.1 Pro Free is the same family one generation back, on its own free endpoint. HeyGen Voice
 * Turbo, the other free model, is left out: it returns raw PCM only and has English voices only.
 */
export const TTS_MODELS = ['fish-audio/s3-pro:free', 'fish-audio/s2.1-pro-free:free'] as const;
const TTS_MODEL_NAMES: Record<string, string> = {
  'fish-audio/s3-pro:free': 'Fish Audio S3 Pro',
  'fish-audio/s2.1-pro-free:free': 'Fish Audio S2.1 Pro',
};
/** A model's name as people would say it, such as "Fish Audio S3 Pro". */
export const ttsModelName = (id: string) => TTS_MODEL_NAMES[id] ?? id.split('/').pop()!.replace(/:free$/, '');
export const TTS_TIMEOUT_MS = 60_000;
/** Fish Audio reads up to about this many characters well in one request. */
export const TTS_MAX_CHARS = 4_000;

/**
 * Who reads a brief aloud: Phonon on this phone, a free model through OpenRouter, or the phone's
 * built-in voice.
 */
export type SpeechVoice = 'phonon' | 'openrouter' | 'device';
export const DEFAULT_SPEECH_VOICE: SpeechVoice = 'phonon';
export const isSpeechVoice = (value: unknown): value is SpeechVoice => value === 'phonon' || value === 'openrouter' || value === 'device';

/**
 * Phonon 31m, Gradium's on-device text to speech (Apache 2.0), as the Core ML bundle from the
 * xn-ptts release that the app's native module is built from. English only. It runs on the
 * Neural Engine, much faster than it plays, and sends nothing anywhere.
 */
export const PHONON_RELEASE = '0.8.0';
export const PHONON_MODEL = {
  url: `https://github.com/gradium-ai/xn-ptts/releases/download/v${PHONON_RELEASE}/phonon-31m-en-coreml.zip`,
  bytes: 94_440_629,
} as const;

/** The everyday voices of the 38 in the bundle, leaving out the characters (dragons, ogres). */
export const PHONON_VOICES = [
  ['default', 'Phonon', 'US'],
  ['Harper', 'Harper', 'US'],
  ['Hadley', 'Hadley', 'US'],
  ['Everly', 'Everly', 'US'],
  ['Preston', 'Preston', 'US'],
  ['Miles', 'Miles', 'US'],
  ['Trevor', 'Trevor', 'US'],
  ['Maeve', 'Maeve', 'UK'],
  ['Imogen', 'Imogen', 'UK'],
  ['Bryony', 'Bryony', 'UK'],
  ['Edwin', 'Edwin', 'UK'],
  ['Hugh', 'Hugh', 'UK'],
  ['Spencer', 'Spencer', 'UK'],
] as const;
export type PhononVoice = (typeof PHONON_VOICES)[number][0];
export const DEFAULT_PHONON_VOICE: PhononVoice = 'default';
export const isPhononVoice = (value: unknown): value is PhononVoice => PHONON_VOICES.some(([id]) => id === value);
export const phononVoiceName = (id: PhononVoice) => PHONON_VOICES.find(([v]) => v === id)![1];

/**
 * Phonon speaks English only. Reading in another language it would mangle the words, so the
 * phone's own voice reads instead. 'auto' means the briefs are taken as they come, in English.
 */
/** Phonon streams as it speaks, so a whole brief is fine; this only guards against a runaway one. */
export const PHONON_MAX_CHARS = 20_000;

export const phononSpeaks = (language: VoiceLanguage) => language === 'auto' || language === 'en';

/**
 * A brief, as it should sound. Markdown marks, links, emoji and score readouts are dropped, and
 * every line ends in a pause, so the voice doesn't run headings into the next sentence.
 */
export function speechText(markdown: string, max = TTS_MAX_CHARS): string {
  const lines = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .split('\n')
    .map((line) => line
      .replace(/^\s{0,3}>\s?/, '')
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]/g, '$1:')
      .replace(/\[([^\]]+)\]/g, '$1:')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[*_~`]+/g, '')
      .replace(/\|\s*Score:\s*\d+/gi, '')
      .replace(/\s*\|\s*/g, '. ')
      .replace(/\s*(?:→|->|=>)\s*/g, ': ')
      .replace(/\p{Extended_Pictographic}️?/gu, '')
      .replace(/\s+/g, ' ')
      .trim())
    .filter((line) => line && !/^[-=_*\s]+$/.test(line))
    .map((line) => (/[.!?:;]$/.test(line) ? line : `${line}.`));
  const text = lines.join('\n');
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('\n'));
  return (end > max / 2 ? cut.slice(0, end + 1) : cut).trim();
}

export interface Speech {
  /** MP3 bytes. */
  audio: ArrayBuffer;
  /** The model that read it. */
  model: string;
}

/** These fail the same way on any model, so there's no point trying the next. */
const stopsTrying = (error: unknown) => error instanceof OpenRouterError && (error.status === 401 || error.status === 402);

/**
 * Reads `text` aloud with the first free OpenRouter model that answers. Only providers that don't
 * keep what they're sent are allowed, since a brief can quote your email.
 */
export async function synthesize(apiKey: string, text: string, fetcher: typeof fetch = fetch): Promise<Speech> {
  const input = text.trim();
  if (!input) throw new Error('There is nothing to read');
  let last: unknown = null;
  for (const model of TTS_MODELS) {
    try {
      const response = await fetcher(`${OPENROUTER_URL}/audio/speech`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'OS' },
        signal: timeoutSignal(TTS_TIMEOUT_MS),
        body: JSON.stringify({ model, input, response_format: 'mp3', provider: { data_collection: 'deny' } }),
      });
      const type = response.headers?.get?.('content-type') ?? '';
      if (!response.ok || type.includes('json')) {
        const data = (await response.json().catch(() => ({}))) as { error?: { message?: string; code?: number } };
        throw new OpenRouterError(data.error?.code ?? response.status, data.error?.message ?? `HTTP ${response.status}`);
      }
      const audio = await response.arrayBuffer();
      if (!audio.byteLength) throw new Error(`${model} returned no audio`);
      return { audio, model };
    } catch (error) {
      last = error;
      if (stopsTrying(error)) break;
    }
  }
  throw last instanceof Error ? last : new Error('No free voice model could read it');
}

/** Why the free voice couldn't read it, in a few words, for the note under the player. */
export function describeSpeechError(error: unknown): string {
  if (error instanceof OpenRouterError) {
    if (error.status === 401) return "OpenRouter didn't accept your key";
    if (error.status === 402) return 'your OpenRouter account needs credit';
    if (error.status === 429) return 'the free voice models are busy';
    if (error.status === 404) return 'no free voice model is available without logging what it reads';
    return `OpenRouter said: ${error.message}`;
  }
  if (error instanceof Error && error.name === 'AbortError') return 'the free voice took too long';
  if (error instanceof Error && /OpenRouter key/.test(error.message)) return "there's no OpenRouter key yet";
  return error instanceof Error ? error.message : 'the free voice failed';
}
